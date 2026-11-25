// Staging Worker for the sync branch: serves the app from the branch the same way production does,
// plus the sync API under /api/. Only the health check exists so far.
import { Guild } from "./guild.js";
import { createAuth } from "./auth.js";
import { guildApi, syncSocket } from "./guild-api.js";
import { planFor } from "./guilds.js";
import { polarWebhook, claimPurchases } from "./payments.js";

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
  return session ? { id: session.user.id, email: session.user.email, name: session.user.name } : null;
}

async function api(request, env, url) {
  if (url.pathname.startsWith("/api/auth/")) return createAuth(env).handler(request);
  if (url.pathname === "/api/me") {
    const user = await sessionUser(request, env);
    // Picks up a purchase made after sign-up with the same email.
    if (user) await claimPurchases(env.DB, user, Date.now());
    return json(user ? { user: user, plan: await planFor(env.DB, user.id, Date.now()) } : { user: null });
  }
  if (url.pathname === "/api/polar/webhook") {
    return request.method === "POST" ? polarWebhook(request, env) : json({ error: "method_not_allowed" }, 405);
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol === "http:") {
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname.startsWith("/api/")) return api(request, env, url);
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
