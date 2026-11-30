// Staging Worker for the sync branch: serves the app from the branch the same way production does,
// plus the sync, account, and admin API under /api/.
import { Guild } from "./guild.js";
import { createAuth } from "./auth.js";
import { guildApi, syncSocket, invitePreview, accountDeletion, kickUser, stopPersonalSync } from "./guild-api.js";
import { guestPage } from "./guests.js";
import { planFor } from "./guilds.js";
import { polarWebhook, claimPurchases } from "./payments.js";
import { accountInfo, listUsers, listPurchases, setPaid, updateUserInfo, inviteMail, reminderMail, transferByAdmin } from "./admin.js";
import { mail } from "./email.js";

export { Guild };

const API_VERSION = 1;

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

async function sessionUser(request, env) {
  const session = await createAuth(env).api.getSession({ headers: request.headers });
  if (!session) return null;
  const u = session.user;
  return { id: u.id, email: u.email, name: u.name, username: u.displayUsername || u.username || null, admin: u.role === "admin" };
}

async function api(request, env, url) {
  if (url.pathname.startsWith("/api/auth/")) return createAuth(env).handler(request);
  if (url.pathname === "/api/me") {
    const user = await sessionUser(request, env);
    // Picks up a purchase made after sign-up with the same email.
    if (user) await claimPurchases(env.DB, user, Date.now());
    return json(user ? { user: user, plan: await planFor(env.DB, user.id, Date.now()) } : { user: null });
  }
  if (url.pathname === "/api/account") {
    const user = await sessionUser(request, env);
    if (!user) return json({ user: null });
    await claimPurchases(env.DB, user, Date.now());
    const info = await accountInfo(env.DB, user, Date.now());
    return json(Object.assign({ user: user, checkout: env.POLAR_CHECKOUT_URL || null }, info));
  }
  if (url.pathname.startsWith("/api/admin/")) {
    const user = await sessionUser(request, env);
    if (!user) return json({ error: "signed_out" }, 401);
    if (!user.admin) return json({ error: "forbidden" }, 403);
    return adminApi(request, env, url, user);
  }
  // The pricing page's Buy button. Without a checkout address it falls back to the account page.
  if (url.pathname === "/api/buy" && request.method === "GET") {
    return Response.redirect(env.POLAR_CHECKOUT_URL || url.origin + "/account.html", 302);
  }
  if (url.pathname === "/api/polar/webhook") {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    return polarWebhook(request, env, (userId) => stopPersonalSync(env, userId));
  }
  if (url.pathname === "/api/invites/preview" && request.method === "GET") return invitePreview(request, env, url);
  if (url.pathname === "/api/account/deletion") {
    const user = await sessionUser(request, env);
    if (!user) return json({ error: "signed_out" }, 401);
    return accountDeletion(request, env, user);
  }
  const sock = url.pathname.match(/^\/api\/v1\/guilds\/([^/]+)\/sync$/);
  if (sock) return syncSocket(request, env, sock[1], await sessionUser(request, env));
  if (url.pathname.startsWith("/api/guilds") || url.pathname === "/api/invites/accept") {
    const user = await sessionUser(request, env);
    if (!user) return json({ error: "signed_out" }, 401);
    // Cookie sessions need an origin check on writes, since the browser sends the cookie from any site.
    if (request.method !== "GET" && request.headers.get("origin") !== env.BASE_URL) return json({ error: "bad_origin" }, 403);
    return guildApi(request, env, url, user);
  }
  if (url.pathname === "/api/health") {
    const row = await env.DB.prepare("SELECT value FROM meta WHERE key = 'schema'").first();
    const stub = env.GUILD.get(env.GUILD.idFromName("health-check"));
    const guild = await (await stub.fetch("https://guild/ping")).json();
    return json({ ok: true, environment: env.ENVIRONMENT, api: API_VERSION, d1Schema: row ? row.value : null, durableObject: guild });
  }
  return json({ error: "Not found" }, 404);
}

async function sendOrFail(env, out) {
  try {
    await mail.send(env, out.to, out.message);
    return json({ ok: true, email: out.to });
  } catch (e) {
    return json({ error: e.message }, 502);
  }
}

async function adminApi(request, env, url, actor) {
  if (request.method === "GET" && url.pathname === "/api/admin/users") {
    return json({ users: await listUsers(env.DB, Date.now()) });
  }
  if (request.method === "GET" && url.pathname === "/api/admin/purchases") return json({ purchases: await listPurchases(env.DB) });
  if (request.method === "POST" && url.pathname === "/api/admin/invite") {
    if (request.headers.get("origin") !== env.BASE_URL) return json({ error: "bad_origin" }, 403);
    let body;
    try { body = await request.json(); } catch (e) { return json({ error: "bad_json" }, 400); }
    const out = await inviteMail(env.DB, body.email, env.BASE_URL);
    if (out.error) return json({ error: out.error }, 400);
    return sendOrFail(env, out);
  }
  const m = url.pathname.match(/^\/api\/admin\/users\/([^/]+)(?:\/(paid|reset|reminder|transfer))?$/);
  if (m && request.method === "POST") {
    if (request.headers.get("origin") !== env.BASE_URL) return json({ error: "bad_origin" }, 403);
    const id = decodeURIComponent(m[1]);
    let body;
    try { body = await request.json(); } catch (e) { return json({ error: "bad_json" }, 400); }
    if (m[2] === "paid") {
      const ok = await setPaid(env.DB, id, body.paid === true, Date.now());
      if (ok && body.paid !== true) await stopPersonalSync(env, id);
      return ok ? json({ ok: true }) : json({ error: "no_user" }, 404);
    }
    if (m[2] === "transfer") {
      const guildId = String(body.guildId || ""), toId = String(body.userId || "");
      const out = await transferByAdmin(env.DB, id, guildId, toId, env.BASE_URL, Date.now());
      if (out.error) return json({ error: out.error }, out.status);
      await kickUser(env, guildId, id);
      await kickUser(env, guildId, toId);
      // The guild has already changed hands, so a failed email is reported, not retried.
      const failed = [];
      for (const one of out.mails) {
        try { await mail.send(env, one.to, one.message); }
        catch (e) { console.log("transfer email failed", e.message); failed.push(one.to); }
      }
      return json({ ok: true, failed });
    }
    if (m[2] === "reminder") {
      const out = await reminderMail(env.DB, id, env.BASE_URL);
      return out ? sendOrFail(env, out) : json({ error: "no_user" }, 404);
    }
    if (m[2] === "reset") {
      const row = await env.DB.prepare('SELECT email FROM "user" WHERE id = ?').bind(id).first();
      if (!row) return json({ error: "no_user" }, 404);
      await createAuth(env).api.requestPasswordReset({ body: { email: row.email, redirectTo: "/reset.html" } });
      return json({ ok: true, email: row.email });
    }
    const out = await updateUserInfo(env.DB, actor.id, id, body, Date.now());
    return json(out, out.ok ? 200 : 400);
  }
  return json({ error: "Not found" }, 404);
}

// A guest page's HTML came from a member's device, so it runs sandboxed: its chart script may draw, but it can't
// reach the network, submit forms, or act as whoever is viewing it.
const GUEST_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox"
};
const GUEST_GONE = {
  missing: "This link isn\u2019t valid.",
  revoked: "This shared quest was taken down by the person who shared it.",
  expired: "This shared quest has expired."
};
async function serveGuest(env, token) {
  const page = await guestPage(env.DB, token, Date.now());
  if (page.status === "ok") return new Response(page.html, { headers: GUEST_HEADERS });
  const body = "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>Sidequest</title>"
    + "<style>body{font-family:system-ui,sans-serif;margin:0;padding:48px 16px;text-align:center;background:#F5EFDC;color:#1A2733}</style></head>"
    + "<body><p>" + GUEST_GONE[page.status] + "</p></body></html>";
  return new Response(body, { status: page.status === "missing" ? 404 : 410, headers: GUEST_HEADERS });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol === "http:") {
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname.startsWith("/api/")) return api(request, env, url);
    const guest = url.pathname.match(/^\/guest\/([A-Za-z0-9_-]{20,100})\/?$/);
    if (guest) return serveGuest(env, guest[1]);
    // An invite link opens the app, which takes it from there; the path stays stable for the phone apps.
    const join = url.pathname.match(/^\/join\/([A-Za-z0-9_-]{20,100})\/?$/);
    if (join) return Response.redirect(url.origin + "/?invite=" + join[1], 302);
    // Static files, as in production: a directory serves its index.html, and "/dir" redirects to "/dir/".
    const last = url.pathname.split("/").pop();
    if (url.pathname.endsWith("/")) {
      url.pathname += "index.html";
      return env.ASSETS.fetch(new Request(url, request));
    }
    if (!last.includes(".")) {
      const dir = new URL(request.url);
      dir.pathname += "/";
      const probe = new URL(dir);
      probe.pathname += "index.html";
      const res = await env.ASSETS.fetch(new Request(probe, request));
      if (res.ok) return Response.redirect(dir.toString(), 301);
    }
    return env.ASSETS.fetch(request);
  }
};
