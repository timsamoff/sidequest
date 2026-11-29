// Run with: node --test server/test/account-delete.test.mjs (from the repo root).
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import * as G from "../src/guilds.js";
import * as Q from "../src/guests.js";
import * as D from "../src/account-delete.js";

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
  return { raw, prepare: (sql) => stmt(sql, []), batch: async (list) => { raw.exec("BEGIN"); try { for (const s of list) s._exec(); raw.exec("COMMIT"); } catch (e) { raw.exec("ROLLBACK"); throw e; } } };
}
function addUser(db, id, name) {
  db.raw.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 0, 0)').run(id, name, id + "@example.com");
  return { id, name, email: id + "@example.com" };
}
function makePaid(db, id) {
  db.raw.prepare("INSERT INTO entitlement (id, user_id, plan, status, source, period_end, created_at, updated_at) VALUES (?, ?, 'paid', 'active', 'manual', NULL, 0, 0)").run("e-" + id, id);
}
async function rejects(promise, code) { await assert.rejects(promise, (e) => e.code === code); }

test("deleting an account: guilds led with others need a decision first, then everything goes", async () => {
  const db = makeDb();
  const ann = addUser(db, "ann", "Ann"), bob = addUser(db, "bob", "Bob"), cy = addUser(db, "cy", "Cy");
  makePaid(db, "ann"); makePaid(db, "bob"); makePaid(db, "cy");
  await G.ensurePersonalGuild(db, ann, NOW);
  const keep = await G.createGuild(db, ann, { name: "Keep" }, NOW);
  const drop = await G.createGuild(db, ann, { name: "Drop" }, NOW);
  const solo = await G.createGuild(db, ann, { name: "Solo" }, NOW);
  const joined = await G.createGuild(db, cy, { name: "Joined" }, NOW);
  for (const g of [keep, drop]) await G.acceptInvite(db, bob, (await G.createInvite(db, ann, g.id, {}, NOW)).token, NOW);
  await G.acceptInvite(db, ann, (await G.createInvite(db, cy, joined.id, {}, NOW)).token, NOW);
  await Q.createGuestLink(db, ann, keep.id, { questId: "q1", html: "<p>x</p>" }, NOW);
  const plan = await D.deletionPlan(db, ann);
  assert.deepEqual(plan.led.filter((g) => g.members.length).map((g) => g.name).sort(), ["Drop", "Keep"]);
  await rejects(D.deleteAccount(db, ann, { [keep.id]: { transfer: "bob" } }), "decide");
  assert.ok(db.raw.prepare('SELECT 1 FROM "user" WHERE id = ?').get("ann"), "nothing is deleted until every guild is decided");
  const out = await D.deleteAccount(db, ann, { [keep.id]: { transfer: "bob" }, [drop.id]: "delete" });
  assert.ok(!db.raw.prepare('SELECT 1 FROM "user" WHERE id = ?').get("ann"));
  const bobs = await G.listGuilds(db, "bob");
  assert.equal(bobs.find((g) => g.id === keep.id).role, "guildmaster");
  assert.ok(!bobs.some((g) => g.id === drop.id));
  assert.ok(!db.raw.prepare("SELECT 1 FROM guild WHERE id = ?").get(solo.id));
  assert.equal((await G.listMembers(db, cy, joined.id)).length, 1);
  assert.ok(out.erase.includes(drop.id) && out.erase.includes(solo.id) && out.kick.includes(joined.id) && out.kick.includes(keep.id));
});
