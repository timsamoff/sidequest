import * as G from "./guilds.js";
import * as Q from "./guests.js";
import { deletionPlan, deleteAccount } from "./account-delete.js";

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

// Asks the guild's Durable Object to close a person's connections so they reopen under the new membership.
export async function kickUser(env, guildId, userId) {
  try {
    const stub = env.GUILD.get(env.GUILD.idFromName(guildId));
    await stub.fetch("https://guild/kick?user=" + encodeURIComponent(userId));
  } catch (e) { console.error("kick failed", e); }
}

// Once someone is no longer paid, closes their Personal Sidequest connections so each device stops syncing it.
export async function stopPersonalSync(env, userId) {
  if ((await G.planFor(env.DB, userId, Date.now())) === "paid") return;
  const row = await env.DB.prepare("SELECT id FROM guild WHERE personal_for = ?").bind(userId).first();
  if (row) await kickUser(env, row.id, userId);
}

// Closes every connection to a deleted guild and erases its stored quests.
async function destroyGuild(env, guildId) {
  try {
    const stub = env.GUILD.get(env.GUILD.idFromName(guildId));
    await stub.fetch("https://guild/destroy", { method: "POST" });
  } catch (e) { console.error("destroy failed", e); }
}

// Opens a device's sync WebSocket after checking the origin, the sign-in, and guild membership.
export async function syncSocket(request, env, guildId, user) {
  if (request.headers.get("upgrade") !== "websocket") return json({ error: "websocket_only" }, 426);
  if (request.headers.get("origin") !== env.BASE_URL) return json({ error: "bad_origin" }, 403);
  if (!user) return json({ error: "signed_out" }, 401);
  const info = await G.memberInfo(env.DB, guildId, user.id);
  if (!info) return json({ error: "no_guild" }, 404);
  // The Personal Sidequest syncs on the paid plan only; shared guilds sync for every member.
  if (info.personal && (await G.planFor(env.DB, user.id, Date.now())) !== "paid") return json({ error: "paid_only" }, 402);
  const headers = new Headers(request.headers);
  headers.set("x-user-id", user.id);
  headers.set("x-role", info.role);
  headers.set("x-personal", info.personal ? "1" : "0");
  const stub = env.GUILD.get(env.GUILD.idFromName(guildId));
  return stub.fetch(new Request("https://guild/sync", { headers: headers }));
}

async function readBody(request) {
  try { return await request.json(); } catch (e) { return {}; }
}

// Account deletion: GET lists the guilds needing a decision; POST deletes once the username is typed to confirm.
export async function accountDeletion(request, env, user) {
  const db = env.DB;
  try {
    if (request.method === "GET") return json({ plan: await deletionPlan(db, user) });
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    if (request.headers.get("origin") !== env.BASE_URL) return json({ error: "bad_origin" }, 403);
    const body = await readBody(request);
    if (!body.confirm || String(body.confirm).trim().toLowerCase() !== String(user.username || user.email).toLowerCase()) return json({ error: "confirm", message: "Type your username to confirm." }, 400);
    const out = await deleteAccount(db, user, body.decisions);
    for (const id of out.erase) await destroyGuild(env, id);
    for (const id of out.kick) await kickUser(env, id, user.id);
    return json({ ok: true });
  } catch (e) {
    if (e instanceof G.GuildError) return json(Object.assign({ error: e.code, message: e.message }, e.extra || {}), e.status);
    console.error("account deletion", e);
    return json({ error: "server_error" }, 500);
  }
}

// The invite preview, before sign-in: limited by address, since the caller may not have an account yet.
export async function invitePreview(request, env, url) {
  const now = Date.now(), ip = request.headers.get("cf-connecting-ip") || "unknown";
  try {
    if (await G.overLimit(env.DB, "invite-preview:" + ip, 30, 600000, now)) return json({ error: "too_many", message: "Too many tries. Wait a few minutes." }, 429);
    return json(await G.previewInvite(env.DB, url.searchParams.get("token"), now));
  } catch (e) {
    if (e instanceof G.GuildError) return json({ error: e.code, message: e.message }, e.status);
    console.error("invite preview", e);
    return json({ error: "server_error" }, 500);
  }
}

// Handles /api/guilds/* and /api/invites/accept for a signed-in user. Throws nothing; errors become JSON.
export async function guildApi(request, env, url, user) {
  const db = env.DB, now = Date.now(), method = request.method;
  const parts = url.pathname.split("/").filter(Boolean).slice(1); // drops "api"
  try {
    if (parts[0] === "invites" && parts[1] === "accept" && parts.length === 2 && method === "POST") {
      if (await G.overLimit(db, "invite-accept:" + user.id, 10, 600000, now)) return json({ error: "too_many", message: "Too many tries. Wait a few minutes, then try the link again." }, 429);
      const body = await readBody(request);
      return json({ guild: await G.acceptInvite(db, user, body.token, now) });
    }
    if (parts[0] !== "guilds") return json({ error: "not_found" }, 404);
    const id = parts[1], sub = parts[2], subId = parts[3];
    if (!id) {
      if (method === "GET") {
        await G.ensurePersonalGuild(db, user, now);
        return json({ guilds: await G.listGuilds(db, user.id), plan: await G.planFor(db, user.id, now) });
      }
      if (method === "POST") return json({ guild: await G.createGuild(db, user, await readBody(request), now) }, 201);
    } else if (!sub) {
      if (method === "PATCH") return json({ guild: await G.updateGuild(db, user, id, await readBody(request)) });
      if (method === "DELETE") {
        await G.deleteGuild(db, user, id);
        await destroyGuild(env, id);
        return json({ ok: true });
      }
    } else if (sub === "invites" && !subId) {
      if (method === "GET") return json({ invites: await G.listInvites(db, user, id, now) });
      if (method === "POST") {
        if (await G.overLimit(db, "invite-create:" + user.id, 20, 3600000, now)) return json({ error: "too_many", message: "That’s a lot of invites at once. Try again in an hour." }, 429);
        return json({ invite: await G.createInvite(db, user, id, await readBody(request), now) }, 201);
      }
    } else if (sub === "invites" && method === "DELETE") {
      await G.revokeInvite(db, user, id, subId, now);
      return json({ ok: true });
    } else if (sub === "guests" && !subId) {
      if (method === "GET") return json({ links: await Q.listGuestLinks(db, user, id, url.searchParams.get("quest"), now) });
      if (method === "POST") {
        if (await G.overLimit(db, "guest-create:" + user.id, 30, 3600000, now)) return json({ error: "too_many", message: "That\u2019s a lot of guest links at once. Try again in an hour." }, 429);
        return json({ link: await Q.createGuestLink(db, user, id, await readBody(request), now) }, 201);
      }
    } else if (sub === "guests" && method === "DELETE") {
      await Q.revokeGuestLink(db, user, id, subId, now);
      return json({ ok: true });
    } else if (sub === "members" && !subId && method === "GET") {
      return json({ members: await G.listMembers(db, user, id) });
    } else if (sub === "members" && method === "DELETE") {
      await G.removeMember(db, user, id, subId);
      await kickUser(env, id, subId);
      return json({ ok: true });
    } else if (sub === "leave" && method === "POST") {
      await G.leaveGuild(db, user, id);
      await kickUser(env, id, user.id);
      return json({ ok: true });
    } else if (sub === "transfer" && method === "POST") {
      const body = await readBody(request);
      await G.transferGuild(db, user, id, body.userId);
      await kickUser(env, id, user.id);
      await kickUser(env, id, body.userId);
      return json({ ok: true });
    }
    return json({ error: "not_found" }, 404);
  } catch (e) {
    if (e instanceof G.GuildError) return json({ error: e.code, message: e.message }, e.status);
    console.error("guild api", e);
    return json({ error: "server_error" }, 500);
  }
}
