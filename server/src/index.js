// Staging Worker for the sync branch: serves the app from the branch the same way production does,
// plus the sync, account, and admin API under /api/.
import { Guild } from "./guild.js";
import { createAuth } from "./auth.js";
import { guildApi, syncSocket, invitePreview } from "./guild-api.js";
import { planFor } from "./guilds.js";
import { polarWebhook, claimPurchases } from "./payments.js";
import { accountInfo, listUsers, listPurchases, setPaid, updateUserInfo, inviteMail, reminderMail } from "./admin.js";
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
  if (url.pathname === "/api/polar/webhook") {
    return request.method === "POST" ? polarWebhook(request, env) : json({ error: "method_not_allowed" }, 405);
  }
  if (url.pathname === "/api/invites/preview" && request.method === "GET") return invitePreview(request, env, url);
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
  const m = url.pathname.match(/^\/api\/admin\/users\/([^/]+)(?:\/(paid|reset|reminder))?$/);
  if (m && request.method === "POST") {
    if (request.headers.get("origin") !== env.BASE_URL) return json({ error: "bad_origin" }, 403);
    const id = decodeURIComponent(m[1]);
    let body;
    try { body = await request.json(); } catch (e) { return json({ error: "bad_json" }, 400); }
    if (m[2] === "paid") {
      const ok = await setPaid(env.DB, id, body.paid === true, Date.now());
      return ok ? json({ ok: true }) : json({ error: "no_user" }, 404);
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol === "http:") {
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname.startsWith("/api/")) return api(request, env, url);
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
