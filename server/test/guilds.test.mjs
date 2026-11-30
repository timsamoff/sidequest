// Run with: node --test server/test/guilds.test.mjs (from the repo root). Uses node's SQLite behind a minimal D1 look-alike.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import * as G from "../src/guilds.js";

const NOW = 1800000000000, DAY = 86400000;

function makeDb() {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = ON");
  const dir = new URL("../migrations/", import.meta.url);
  for (const f of readdirSync(dir).sort()) raw.exec(readFileSync(new URL(f, dir), "utf8"));
  const stmt = (sql, args) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => { const r = raw.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
    first: async () => raw.prepare(sql).get(...args) || null,
    all: async () => ({ results: raw.prepare(sql).all(...args) }),
    _exec: () => raw.prepare(sql).run(...args)
  });
  return {
    raw,
    prepare: (sql) => stmt(sql, []),
    batch: async (list) => {
      raw.exec("BEGIN");
      try { for (const s of list) s._exec(); raw.exec("COMMIT"); } catch (e) { raw.exec("ROLLBACK"); throw e; }
    }
  };
}

function addUser(db, id, name) {
  db.raw.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 0, 0)')
    .run(id, name, id + "@example.com");
  return { id, name, email: id + "@example.com" };
}

function makePaid(db, userId) {
  db.raw.prepare("INSERT INTO entitlement (id, user_id, plan, status, source, period_end, created_at, updated_at) VALUES (?, ?, 'paid', 'active', 'manual', NULL, 0, 0)")
    .run("e-" + userId, userId);
}

async function rejects(promise, code) {
  await assert.rejects(promise, (e) => e instanceof G.GuildError && e.code === code, "expected " + code);
}

test("a personal guild is made once and the user is its Guildmaster", async () => {
  const db = makeDb(), ann = addUser(db, "ann", "Ann");
  const a = await G.ensurePersonalGuild(db, ann, NOW), b = await G.ensurePersonalGuild(db, ann, NOW);
  assert.equal(a, b);
  const list = await G.listGuilds(db, "ann");
  assert.equal(list.length, 1);
  assert.equal(list[0].personal, true);
  assert.equal(list[0].role, "guildmaster");
});

test("plan: free by default, paid with an active entitlement, grace counts, expired does not", async () => {
  const db = makeDb(); addUser(db, "ann", "Ann");
  assert.equal(await G.planFor(db, "ann", NOW), "free");
  db.raw.prepare("INSERT INTO entitlement (id, user_id, plan, status, source, period_end, created_at, updated_at) VALUES ('x', 'ann', 'paid', 'active', 'web', ?, 0, 0)").run(NOW + DAY);
  assert.equal(await G.planFor(db, "ann", NOW), "paid");
  assert.equal(await G.planFor(db, "ann", NOW + 2 * DAY), "free");
  db.raw.prepare("UPDATE entitlement SET status = 'grace' WHERE id = 'x'").run();
  assert.equal(await G.planFor(db, "ann", NOW + 2 * DAY), "paid");
  db.raw.prepare("UPDATE entitlement SET status = 'lapsed' WHERE id = 'x'").run();
  assert.equal(await G.planFor(db, "ann", NOW), "free");
});

test("only a paid user can create another guild, and names and colors are checked", async () => {
  const db = makeDb(), ann = addUser(db, "ann", "Ann");
  await G.ensurePersonalGuild(db, ann, NOW);
  await rejects(G.createGuild(db, ann, { name: "Crew" }, NOW), "paid_only");
  makePaid(db, "ann");
  await rejects(G.createGuild(db, ann, { name: "  " }, NOW), "bad_name");
  await rejects(G.createGuild(db, ann, { name: "x".repeat(61) }, NOW), "bad_name");
  await rejects(G.createGuild(db, ann, { name: "Crew", color: "Not A Color!" }, NOW), "bad_color");
  const g = await G.createGuild(db, ann, { name: "Crew", color: "brass" }, NOW);
  assert.equal(g.role, "guildmaster");
  assert.equal((await G.listGuilds(db, "ann")).length, 2);
});

test("invites: paid Guildmaster only, never on a personal guild, token stored hashed", async () => {
  const db = makeDb(), ann = addUser(db, "ann", "Ann"), bob = addUser(db, "bob", "Bob");
  const personal = await G.ensurePersonalGuild(db, ann, NOW);
  await rejects(G.createInvite(db, ann, personal, {}, NOW), "personal_guild");
  makePaid(db, "ann");
  const guild = await G.createGuild(db, ann, { name: "Crew" }, NOW);
  await G.ensurePersonalGuild(db, bob, NOW);
  await rejects(G.createInvite(db, bob, guild.id, {}, NOW), "no_guild");
  await rejects(G.createInvite(db, ann, guild.id, { days: 31 }, NOW), "bad_days");
  const inv = await G.createInvite(db, ann, guild.id, {}, NOW);
  assert.equal(inv.expiresAt, NOW + 7 * DAY);
  const stored = db.raw.prepare("SELECT token_hash FROM guild_invite").get().token_hash;
  assert.notEqual(stored, inv.token);
  assert.equal(stored.length, 64);
});

test("accepting: joins as a member, repeats are harmless, bad links are refused", async () => {
  const db = makeDb(), ann = addUser(db, "ann", "Ann"), bob = addUser(db, "bob", "Bob");
  makePaid(db, "ann");
  const guild = await G.createGuild(db, ann, { name: "Crew" }, NOW);
  const inv = await G.createInvite(db, ann, guild.id, {}, NOW);
  await rejects(G.acceptInvite(db, bob, "nonsense", NOW), "no_invite");
  const first = await G.acceptInvite(db, bob, inv.token, NOW);
  assert.equal(first.alreadyMember, false);
  assert.equal((await G.acceptInvite(db, bob, inv.token, NOW)).alreadyMember, true);
  const joined = (await G.listGuilds(db, "bob")).find((g) => g.id === guild.id);
  assert.equal(joined.role, "member");
  assert.equal(joined.guildmaster, "Ann");
  const late = await G.createInvite(db, ann, guild.id, { days: 1 }, NOW);
  await rejects(G.acceptInvite(db, addUser(db, "cy", "Cy"), late.token, NOW + 2 * DAY), "invite_expired");
});

test("a single-use invite works once, and a revoked invite never works", async () => {
  const db = makeDb(), ann = addUser(db, "ann", "Ann");
  makePaid(db, "ann");
  const guild = await G.createGuild(db, ann, { name: "Crew" }, NOW);
  const once = await G.createInvite(db, ann, guild.id, { singleUse: true }, NOW);
  await G.acceptInvite(db, addUser(db, "bob", "Bob"), once.token, NOW);
  await rejects(G.acceptInvite(db, addUser(db, "cy", "Cy"), once.token, NOW), "invite_used");
  const gone = await G.createInvite(db, ann, guild.id, {}, NOW);
  assert.equal((await G.listInvites(db, ann, guild.id, NOW)).length, 1);
  await G.revokeInvite(db, ann, guild.id, gone.id, NOW);
  await rejects(G.acceptInvite(db, addUser(db, "di", "Di"), gone.token, NOW), "invite_revoked");
  assert.equal((await G.listInvites(db, ann, guild.id, NOW)).length, 0);
  await rejects(G.revokeInvite(db, ann, guild.id, gone.id, NOW), "no_invite");
});

test("a free user can join one guild by invite; a paid user can join more", async () => {
  const db = makeDb(), ann = addUser(db, "ann", "Ann"), bob = addUser(db, "bob", "Bob");
  makePaid(db, "ann");
  const g1 = await G.createGuild(db, ann, { name: "One" }, NOW), g2 = await G.createGuild(db, ann, { name: "Two" }, NOW);
  const i1 = await G.createInvite(db, ann, g1.id, {}, NOW), i2 = await G.createInvite(db, ann, g2.id, {}, NOW);
  await G.acceptInvite(db, bob, i1.token, NOW);
  await rejects(G.acceptInvite(db, bob, i2.token, NOW), "free_join_limit");
  makePaid(db, "bob");
  await G.acceptInvite(db, bob, i2.token, NOW);
  assert.equal((await G.listGuilds(db, "bob")).length, 2);
});

test("a free user's single-use invite is not spent when the join limit refuses them", async () => {
  const db = makeDb(), ann = addUser(db, "ann", "Ann"), bob = addUser(db, "bob", "Bob");
  makePaid(db, "ann");
  const g1 = await G.createGuild(db, ann, { name: "One" }, NOW), g2 = await G.createGuild(db, ann, { name: "Two" }, NOW);
  await G.acceptInvite(db, bob, (await G.createInvite(db, ann, g1.id, {}, NOW)).token, NOW);
  const once = await G.createInvite(db, ann, g2.id, { singleUse: true }, NOW);
  await rejects(G.acceptInvite(db, bob, once.token, NOW), "free_join_limit");
  assert.equal((await G.listInvites(db, ann, g2.id, NOW)).length, 1);
});

test("members: names for members, emails only for the Guildmaster, removal and leaving", async () => {
  const db = makeDb(), ann = addUser(db, "ann", "Ann"), bob = addUser(db, "bob", "");
  makePaid(db, "ann");
  const guild = await G.createGuild(db, ann, { name: "Crew" }, NOW);
  await G.acceptInvite(db, bob, (await G.createInvite(db, ann, guild.id, {}, NOW)).token, NOW);
  const asMaster = await G.listMembers(db, ann, guild.id), asMember = await G.listMembers(db, bob, guild.id);
  assert.equal(asMaster[0].role, "guildmaster");
  assert.equal(asMaster[1].email, "bob@example.com");
  assert.equal(asMember[1].displayName, "bob");
  assert.equal(asMember[1].email, undefined);
  await rejects(G.removeMember(db, bob, guild.id, "ann"), "not_guildmaster");
  await rejects(G.removeMember(db, ann, guild.id, "ann"), "is_guildmaster");
  await G.removeMember(db, ann, guild.id, "bob");
  assert.equal((await G.listGuilds(db, "bob")).some((g) => g.id === guild.id), false);
  await G.acceptInvite(db, bob, (await G.createInvite(db, ann, guild.id, {}, NOW)).token, NOW);
  await G.leaveGuild(db, bob, guild.id);
  await rejects(G.leaveGuild(db, ann, guild.id), "is_guildmaster");
});

test("transfer: the Guildmaster hands the guild to a member and becomes a member", async () => {
  const db = makeDb(), ann = addUser(db, "ann", "Ann"), bob = addUser(db, "bob", "Bob");
  makePaid(db, "ann");
  const guild = await G.createGuild(db, ann, { name: "Crew" }, NOW);
  await rejects(G.transferGuild(db, ann, guild.id, "bob"), "no_member");
  await G.acceptInvite(db, bob, (await G.createInvite(db, ann, guild.id, {}, NOW)).token, NOW);
  await rejects(G.transferGuild(db, bob, guild.id, "ann"), "not_guildmaster");
  await G.transferGuild(db, ann, guild.id, "bob");
  assert.equal((await G.listGuilds(db, "bob")).find((g) => g.id === guild.id).role, "guildmaster");
  assert.equal((await G.listGuilds(db, "ann")).find((g) => g.id === guild.id).role, "member");
});

test("a personal guild cannot be left, transferred, or have members removed", async () => {
  const db = makeDb(), ann = addUser(db, "ann", "Ann"), bob = addUser(db, "bob", "Bob");
  const mine = await G.ensurePersonalGuild(db, ann, NOW);
  await G.ensurePersonalGuild(db, bob, NOW);
  await rejects(G.leaveGuild(db, ann, mine), "personal_guild");
  await rejects(G.transferGuild(db, ann, mine, "bob"), "personal_guild");
  await rejects(G.removeMember(db, ann, mine, "bob"), "personal_guild");
});

test("only the Guildmaster can rename a guild", async () => {
  const db = makeDb(), ann = addUser(db, "ann", "Ann"), bob = addUser(db, "bob", "Bob");
  makePaid(db, "ann");
  const guild = await G.createGuild(db, ann, { name: "Crew" }, NOW);
  await G.acceptInvite(db, bob, (await G.createInvite(db, ann, guild.id, {}, NOW)).token, NOW);
  await rejects(G.updateGuild(db, bob, guild.id, { name: "Mine" }), "not_guildmaster");
  await rejects(G.updateGuild(db, ann, guild.id, {}), "nothing_to_change");
  assert.equal((await G.updateGuild(db, ann, guild.id, { name: "Fellowship", color: "slate" })).name, "Fellowship");
});

test("deleting a user removes their memberships but not other people's guilds", async () => {
  const db = makeDb(), ann = addUser(db, "ann", "Ann"), bob = addUser(db, "bob", "Bob");
  await G.ensurePersonalGuild(db, bob, NOW);
  makePaid(db, "ann");
  const guild = await G.createGuild(db, ann, { name: "Crew" }, NOW);
  await G.acceptInvite(db, bob, (await G.createInvite(db, ann, guild.id, {}, NOW)).token, NOW);
  db.raw.prepare('DELETE FROM guild_member WHERE user_id = ?').run("bob");
  db.raw.prepare('DELETE FROM "user" WHERE id = ?').run("bob");
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM guild WHERE personal_for = 'bob'").get().n, 0);
  assert.equal((await G.listGuilds(db, "ann")).some((g) => g.id === guild.id), true);
});

test("delete: only the Guildmaster deletes a shared guild, and members and invites go with it", async () => {
  const db = makeDb();
  const ann = addUser(db, "ann", "Ann"), bob = addUser(db, "bob", "Bob");
  makePaid(db, "ann");
  const guild = await G.createGuild(db, ann, { name: "Crew" }, NOW);
  const inv = await G.createInvite(db, ann, guild.id, {}, NOW);
  await G.acceptInvite(db, bob, inv.token, NOW);
  await rejects(G.deleteGuild(db, bob, guild.id), "not_guildmaster");
  const personal = await G.ensurePersonalGuild(db, ann, NOW);
  await rejects(G.deleteGuild(db, ann, personal), "personal_guild");
  const told = await G.deleteGuild(db, ann, guild.id);
  assert.deepEqual(told.sort(), ["ann", "bob"]);
  assert.equal((await G.listGuilds(db, "bob")).some((g) => g.id === guild.id), false);
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM guild_invite WHERE guild_id = ?").get(guild.id).n, 0);
});

test("preview: an invite shows its guild and Guildmaster, and says when it can't be used", async () => {
  const db = makeDb();
  const ann = addUser(db, "ann", "Ann"), bob = addUser(db, "bob", "Bob");
  makePaid(db, "ann");
  const guild = await G.createGuild(db, ann, { name: "Crew", color: "blue" }, NOW);
  const inv = await G.createInvite(db, ann, guild.id, { singleUse: true }, NOW);
  const p = await G.previewInvite(db, inv.token, NOW);
  assert.equal(p.status, "ok");
  assert.equal(p.guild.name, "Crew");
  assert.equal(p.guild.guildmaster, "Ann");
  await G.acceptInvite(db, bob, inv.token, NOW);
  assert.equal((await G.previewInvite(db, inv.token, NOW)).status, "used");
  const late = await G.createInvite(db, ann, guild.id, { days: 1 }, NOW);
  assert.equal((await G.previewInvite(db, late.token, NOW + 2 * DAY)).status, "expired");
  await rejects(G.previewInvite(db, "nonsense", NOW), "no_invite");
});

test("an invite is refused while the Guildmaster is free, and works again once they repay", async () => {
  const db = makeDb(), ann = addUser(db, "ann", "Ann"), bob = addUser(db, "bob", "Bob"), cy = addUser(db, "cy", "Cy");
  makePaid(db, "ann");
  const guild = await G.createGuild(db, ann, { name: "Crew" }, NOW);
  const inv = await G.createInvite(db, ann, guild.id, {}, NOW), once = await G.createInvite(db, ann, guild.id, { singleUse: true }, NOW);
  await G.acceptInvite(db, bob, inv.token, NOW);
  db.raw.prepare("UPDATE entitlement SET status = 'canceled' WHERE user_id = 'ann'").run();
  await rejects(G.previewInvite(db, once.token, NOW), "guild_closed");
  await rejects(G.acceptInvite(db, cy, once.token, NOW), "guild_closed");
  assert.equal((await G.acceptInvite(db, bob, inv.token, NOW)).alreadyMember, true);
  db.raw.prepare("UPDATE entitlement SET status = 'active' WHERE user_id = 'ann'").run();
  assert.equal((await G.acceptInvite(db, cy, once.token, NOW)).alreadyMember, false);
});

test("overLimit: a key is allowed max times per window, then refused until the window passes", async () => {
  const db = makeDb();
  for (let i = 0; i < 3; i++) assert.equal(await G.overLimit(db, "k", 3, 1000, NOW), false);
  assert.equal(await G.overLimit(db, "k", 3, 1000, NOW + 10), true);
  assert.equal(await G.overLimit(db, "k", 3, 1000, NOW + 1001), false);
});

test("members: a member with no display name shows their username", async () => {
  const db = makeDb();
  const ann = addUser(db, "ann", "Ann"), bob = addUser(db, "bob", "");
  db.raw.prepare('UPDATE "user" SET username = ?, displayUsername = ? WHERE id = ?').run("bobby", "Bobby", "bob");
  makePaid(db, "ann");
  const guild = await G.createGuild(db, ann, { name: "Crew" }, NOW);
  await G.acceptInvite(db, bob, (await G.createInvite(db, ann, guild.id, {}, NOW)).token, NOW);
  assert.equal((await G.listMembers(db, ann, guild.id)).find((m) => m.userId === "bob").displayName, "Bobby");
});

test("sync: a free plan's personal guild is refused, a joined guild is not", async () => {
  const { syncSocket, stopPersonalSync } = await import("../src/guild-api.js");
  const db = makeDb(), ann = addUser(db, "ann", "Ann"), bo = addUser(db, "bo", "Bo");
  const mine = await G.ensurePersonalGuild(db, ann, NOW), bos = await G.ensurePersonalGuild(db, bo, NOW);
  makePaid(db, "bo");
  const shared = await G.createGuild(db, bo, { name: "Crew" }, NOW);
  const invite = await G.createInvite(db, bo, shared.id, {}, NOW);
  await G.acceptInvite(db, ann, invite.token, NOW);
  const opened = [], kicked = [];
  const env = {
    DB: db, BASE_URL: "https://x.test",
    GUILD: { idFromName: (n) => n, get: (id) => ({ fetch: async (req) => { (String(req.url || req).includes("/kick") ? kicked : opened).push(id); return new Response("ok"); } }) }
  };
  const ask = () => new Request("https://x.test/api", { headers: { upgrade: "websocket", origin: "https://x.test" } });
  assert.equal((await syncSocket(ask(), env, mine, ann)).status, 402);
  assert.equal((await syncSocket(ask(), env, shared.id, ann)).status, 200);
  assert.equal((await syncSocket(ask(), env, bos, bo)).status, 200);
  assert.deepEqual(opened, [shared.id, bos]);
  await stopPersonalSync(env, "bo");
  assert.deepEqual(kicked, [], "a paid account keeps syncing");
  await stopPersonalSync(env, "ann");
  assert.deepEqual(kicked, [mine]);
});
