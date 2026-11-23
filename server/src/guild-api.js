import * as G from "./guilds.js";

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

async function readBody(request) {
  try { return await request.json(); } catch (e) { return {}; }
}

// Handles /api/guilds/* and /api/invites/accept for a signed-in user. Throws nothing; errors become JSON.
export async function guildApi(request, env, url, user) {
  const db = env.DB, now = Date.now(), method = request.method;
  const parts = url.pathname.split("/").filter(Boolean).slice(1); // drops "api"
  try {
    if (parts[0] === "invites" && parts[1] === "accept" && parts.length === 2 && method === "POST") {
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
    } else if (sub === "invites" && !subId) {
      if (method === "GET") return json({ invites: await G.listInvites(db, user, id, now) });
      if (method === "POST") return json({ invite: await G.createInvite(db, user, id, await readBody(request), now) }, 201);
    } else if (sub === "invites" && method === "DELETE") {
      await G.revokeInvite(db, user, id, subId, now);
      return json({ ok: true });
    } else if (sub === "members" && !subId && method === "GET") {
      return json({ members: await G.listMembers(db, user, id) });
    } else if (sub === "members" && method === "DELETE") {
      await G.removeMember(db, user, id, subId);
      return json({ ok: true });
    } else if (sub === "leave" && method === "POST") {
      await G.leaveGuild(db, user, id);
      return json({ ok: true });
    } else if (sub === "transfer" && method === "POST") {
      const body = await readBody(request);
      await G.transferGuild(db, user, id, body.userId);
      return json({ ok: true });
    }
    return json({ error: "not_found" }, 404);
  } catch (e) {
    if (e instanceof G.GuildError) return json({ error: e.code, message: e.message }, e.status);
    console.error("guild api", e);
    return json({ error: "server_error" }, 500);
  }
}
