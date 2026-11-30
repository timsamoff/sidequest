// Run with: node --test server/test/guests.test.mjs (from the repo root).
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import * as G from "../src/guilds.js";
import * as Q from "../src/guests.js";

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

test("guest links: a personal guild shares free; a shared guild needs the paid plan", async () => {
  const db = makeDb();
  const ann = addUser(db, "ann", "Ann"), bob = addUser(db, "bob", "Bob");
  const mine = await G.ensurePersonalGuild(db, bob, NOW);
  const link = await Q.createGuestLink(db, bob, mine, { questId: "q1", title: "Paint", html: "<p>Hi</p>" }, NOW);
  assert.equal((await Q.guestPage(db, link.token, NOW)).html, "<p>Hi</p>");
  makePaid(db, "ann");
  const crew = await G.createGuild(db, ann, { name: "Crew" }, NOW);
  await G.acceptInvite(db, bob, (await G.createInvite(db, ann, crew.id, {}, NOW)).token, NOW);
  await rejects(Q.createGuestLink(db, bob, crew.id, { questId: "q2", html: "<p>x</p>" }, NOW), "paid_only");
  const annLink = await Q.createGuestLink(db, ann, crew.id, { questId: "q2", html: "<p>x</p>", expiresAt: NOW + DAY }, NOW);
  assert.equal((await Q.guestPage(db, annLink.token, NOW + 2 * DAY)).status, "expired");
});

test("guest links: listed per quest, revoked by their maker or the Guildmaster, and gone with the guild", async () => {
  const db = makeDb();
  const ann = addUser(db, "ann", "Ann"), bob = addUser(db, "bob", "Bob");
  makePaid(db, "ann"); makePaid(db, "bob");
  const crew = await G.createGuild(db, ann, { name: "Crew" }, NOW);
  await G.acceptInvite(db, bob, (await G.createInvite(db, ann, crew.id, {}, NOW)).token, NOW);
  const a = await Q.createGuestLink(db, ann, crew.id, { questId: "q1", html: "<p>a</p>" }, NOW);
  const b = await Q.createGuestLink(db, bob, crew.id, { questId: "q1", html: "<p>b</p>" }, NOW + 1);
  const listBob = await Q.listGuestLinks(db, bob, crew.id, "q1", NOW + 2);
  assert.equal(listBob.length, 2);
  assert.deepEqual(listBob.map((l) => l.canRevoke), [true, false]);
  await rejects(Q.revokeGuestLink(db, bob, crew.id, a.token, NOW), "not_allowed");
  await Q.revokeGuestLink(db, ann, crew.id, b.token, NOW);
  assert.equal((await Q.guestPage(db, b.token, NOW)).status, "revoked");
  const gone = db.raw.prepare("SELECT html, title FROM guest_link WHERE token = ?").get(b.token);
  assert.deepEqual([gone.html, gone.title], ["", ""], "a revoked link keeps no copy");
  await rejects(Q.createGuestLink(db, ann, crew.id, { questId: "q1", html: "x".repeat(Q.MAX_GUEST_HTML + 1) }, NOW), "too_big");
  await G.deleteGuild(db, ann, crew.id);
  assert.equal((await Q.guestPage(db, a.token, NOW)).status, "missing");
});
