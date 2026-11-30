// Run with: node --test server/test/*.test.mjs (from the repo root). Uses node's SQLite behind a minimal D1 look-alike.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import * as A from "../src/admin.js";
import { planFor, ensurePersonalGuild, createGuild, createInvite, acceptInvite } from "../src/guilds.js";
import { hashPassword, verifyPassword } from "../src/auth.js";

const NOW = 1800000000000;

function makeDb() {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = ON");
  const dir = new URL("../migrations/", import.meta.url);
  for (const f of readdirSync(dir).sort()) raw.exec(readFileSync(new URL(f, dir), "utf8"));
  const stmt = (sql, args) => ({
    bind: (...a) => stmt(sql, a),
    _exec: () => raw.prepare(sql).run(...args),
    run: async () => { const r = raw.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
    first: async () => raw.prepare(sql).get(...args) || null,
    all: async () => ({ results: raw.prepare(sql).all(...args) })
  });
  const batch = async (list) => {
    raw.exec("BEGIN");
    try { for (const s of list) s._exec(); raw.exec("COMMIT"); } catch (e) { raw.exec("ROLLBACK"); throw e; }
  };
  return { raw, prepare: (sql) => stmt(sql, []), batch };
}

function addUser(db, id, email, role) {
  db.raw.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt, role) VALUES (?, ?, ?, 1, ?, ?, ?)')
    .run(id, "", email, "2026-11-2" + id.length + "T00:00:00.000Z", "2026-11-25T00:00:00.000Z", role || null);
  return { id, email };
}

function addPurchase(db, orderId, email, userId) {
  db.raw.prepare("INSERT INTO purchase (order_id, source, email, product_id, status, amount, currency, user_id, created_at, updated_at) "
    + "VALUES (?, 'polar', ?, 'p', 'paid', 500, 'usd', ?, ?, ?)").run(orderId, email, userId, NOW, NOW);
  if (userId) {
    db.raw.prepare("INSERT INTO entitlement (id, user_id, plan, status, source, source_ref, period_end, created_at, updated_at) "
      + "VALUES (?, ?, 'paid', 'active', 'polar', ?, NULL, ?, ?)").run("polar-" + orderId, userId, orderId, NOW, NOW);
  }
}

test("migrations 0005 to 0010 add the admin, username, rate-limit, history, guest link, and refund pieces", () => {
  const db = makeDb();
  const cols = db.raw.prepare('PRAGMA table_info("user")').all().map((c) => c.name);
  for (const c of ["role", "banned", "banReason", "banExpires"]) assert.ok(cols.includes(c), c);
  assert.ok(db.raw.prepare('PRAGMA table_info("session")').all().some((c) => c.name === "impersonatedBy"));
  assert.ok(cols.includes("username") && cols.includes("displayUsername"));
  assert.ok(db.raw.prepare("SELECT name FROM sqlite_master WHERE name = 'rateLimit'").get());
  assert.ok(db.raw.prepare("SELECT name FROM sqlite_master WHERE name = 'user_history'").get());
  assert.ok(db.raw.prepare("SELECT name FROM sqlite_master WHERE name = 'guest_link'").get());
  assert.ok(db.raw.prepare("SELECT name FROM pragma_table_info('purchase')").all().some((c) => c.name === "refunded_amount"));
  assert.equal(db.raw.prepare("SELECT value FROM meta WHERE key = 'schema'").get().value, "10");
});

test("accountInfo reports plan, purchases, and guilds", async () => {
  const db = makeDb();
  const ann = addUser(db, "ann", "ann@example.com");
  addPurchase(db, "o1", ann.email, ann.id);
  const info = await A.accountInfo(db, ann, NOW);
  assert.equal(info.plan, "paid");
  assert.equal(info.purchases.length, 1);
  assert.equal(info.purchases[0].order_id, "o1");
  assert.equal(info.guilds, 0);
});

test("listUsers shows each person's plan and admin flag, newest first", async () => {
  const db = makeDb();
  addUser(db, "bo", "bo@example.com", "admin");
  const ann = addUser(db, "ann", "ann@example.com");
  addPurchase(db, "o1", ann.email, ann.id);
  const users = await A.listUsers(db, NOW);
  assert.deepEqual(users.map((u) => u.id), ["ann", "bo"]);
  assert.equal(users[0].plan, "paid");
  assert.equal(users[1].plan, "free");
  assert.equal(users[1].admin, true);
});

test("listPurchases includes waiting purchases with no account", async () => {
  const db = makeDb();
  addPurchase(db, "o2", "new@example.com", null);
  const list = await A.listPurchases(db);
  assert.equal(list.length, 1);
  assert.equal(list[0].user_id, null);
});

test("an admin can hand a shared guild to a member, and both are written to", async () => {
  const db = makeDb();
  const ann = addUser(db, "ann", "ann@example.com"), bo = addUser(db, "bo", "bo@example.com");
  await A.setPaid(db, ann.id, true, NOW);
  await ensurePersonalGuild(db, ann, NOW);
  const guild = await createGuild(db, ann, { name: "Crew" }, NOW);
  assert.equal((await A.transferByAdmin(db, ann.id, guild.id, bo.id, "https://x.test", NOW)).status, 404);
  await acceptInvite(db, bo, (await createInvite(db, ann, guild.id, {}, NOW)).token, NOW);
  const led = async (id) => (await A.listUsers(db, NOW)).find((u) => u.id === id).led;
  assert.deepEqual(await led("ann"), [{ id: guild.id, name: "Crew", members: ["bo"] }]);
  const out = await A.transferByAdmin(db, ann.id, guild.id, bo.id, "https://x.test", NOW);
  assert.deepEqual(out.mails.map((m) => m.to), ["ann@example.com", "bo@example.com"]);
  assert.match(out.mails[0].message.text, /made bo the Guildmaster of Crew\./);
  assert.match(out.mails[1].message.text, /made you the Guildmaster of Crew\./);
  assert.match(out.mails[1].message.text, /requires a paid plan/);
  assert.deepEqual(await led("ann"), []);
  assert.deepEqual(await led("bo"), [{ id: guild.id, name: "Crew", members: ["ann"] }]);
  assert.equal((await A.transferByAdmin(db, ann.id, guild.id, bo.id, "https://x.test", NOW)).status, 403);
});

test("setPaid gives paid, removes it, and gives it again", async () => {
  const db = makeDb();
  const ann = addUser(db, "ann", "ann@example.com");
  assert.equal(await A.setPaid(db, ann.id, true, NOW), true);
  assert.equal(await planFor(db, ann.id, NOW), "paid");
  await A.setPaid(db, ann.id, false, NOW);
  assert.equal(await planFor(db, ann.id, NOW), "free");
  await A.setPaid(db, ann.id, true, NOW);
  assert.equal(await planFor(db, ann.id, NOW), "paid");
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM entitlement").get().n, 1);
});

test("removing paid also cancels a purchase's entitlement", async () => {
  const db = makeDb();
  const ann = addUser(db, "ann", "ann@example.com");
  addPurchase(db, "o1", ann.email, ann.id);
  await A.setPaid(db, ann.id, false, NOW);
  assert.equal(await planFor(db, ann.id, NOW), "free");
});

test("setPaid refuses an unknown user", async () => {
  assert.equal(await A.setPaid(makeDb(), "nobody", true, NOW), false);
});

test("usernames are unique, but many accounts can have none", () => {
  const db = makeDb();
  addUser(db, "ann", "ann@example.com");
  addUser(db, "bo", "bo@example.com");
  db.raw.prepare('UPDATE "user" SET username = ? WHERE id = ?').run("quester", "ann");
  assert.throws(() => db.raw.prepare('UPDATE "user" SET username = ? WHERE id = ?').run("quester", "bo"));
});

test("password hashes verify the right password and reject the wrong one", async () => {
  const hash = await hashPassword("correct horse battery");
  assert.notEqual(hash, await hashPassword("correct horse battery"));
  assert.equal(await verifyPassword({ hash, password: "correct horse battery" }), true);
  assert.equal(await verifyPassword({ hash, password: "wrong horse battery" }), false);
  assert.equal(await verifyPassword({ hash: "garbage", password: "x" }), false);
});

test("an admin edits another account's username, name, email, and role", async () => {
  const db = makeDb();
  addUser(db, "boss", "boss@example.com", "admin");
  addUser(db, "ann", "ann@example.com");
  const out = await A.updateUserInfo(db, "boss", "ann", { username: "Ann.Q", name: "Ann", email: "Ann2@Example.com", admin: true }, NOW);
  assert.deepEqual(out, { ok: true });
  const row = db.raw.prepare('SELECT username, "displayUsername" AS du, name, email, role FROM "user" WHERE id = ?').get("ann");
  assert.deepEqual({ ...row }, { username: "ann.q", du: "Ann.Q", name: "Ann", email: "ann2@example.com", role: "admin" });
});

test("an admin edit refuses taken usernames and emails, and self-demotion", async () => {
  const db = makeDb();
  addUser(db, "boss", "boss@example.com", "admin");
  addUser(db, "ann", "ann@example.com");
  db.raw.prepare('UPDATE "user" SET username = ? WHERE id = ?').run("boss", "boss");
  assert.equal((await A.updateUserInfo(db, "boss", "ann", { username: "BOSS", email: "ann@example.com" }, NOW)).field, "username");
  assert.equal((await A.updateUserInfo(db, "boss", "ann", { username: "ann", email: "Boss@example.com" }, NOW)).field, "email");
  assert.equal((await A.updateUserInfo(db, "boss", "boss", { username: "boss", email: "boss@example.com", admin: false }, NOW)).field, "admin");
  assert.equal((await A.updateUserInfo(db, "boss", "ann", { username: "a", email: "ann@example.com" }, NOW)).field, "username");
  assert.equal((await A.updateUserInfo(db, "boss", "nobody", { email: "x@example.com" }, NOW)).error, "That account no longer exists.");
});

test("the admin list shows each account's last earlier username and display name", async () => {
  const db = makeDb();
  addUser(db, "boss", "boss@example.com", "admin");
  addUser(db, "ann", "ann@example.com");
  await A.updateUserInfo(db, "boss", "ann", { username: "first", name: "Ann", email: "ann@example.com" }, NOW);
  await A.updateUserInfo(db, "boss", "ann", { username: "Second", name: "Annie", email: "ann@example.com" }, NOW + 1);
  const ann = (await A.listUsers(db, NOW)).find((u) => u.id === "ann");
  assert.equal(ann.username, "Second");
  assert.equal(ann.previousUsername, "first");
  assert.equal(ann.previousName, "Ann");
});

test("recordChanges skips fields that didn't change", async () => {
  const db = makeDb();
  addUser(db, "ann", "ann@example.com");
  const n = await A.recordChanges(db, "ann", { username: null, name: "", email: "ann@example.com" }, { name: "", email: "ANN@example.com" }, "ann", NOW);
  assert.equal(n, 0);
});

test("invite: sends the join link to a new address and refuses one with an account", async () => {
  const db = makeDb(); addUser(db, "ann", "ann@example.com");
  const out = await A.inviteMail(db, " New@Example.com ", "https://sq.test");
  assert.equal(out.to, "new@example.com");
  assert.equal(out.message.subject, "You’re invited to Sidequest");
  assert.match(out.message.text, /https:\/\/sq\.test\/join\.html/);
  assert.doesNotMatch(out.message.text, /expires/);
  assert.equal((await A.inviteMail(db, "ANN@example.com", "https://sq.test")).error, "That email already has an account.");
  assert.equal((await A.inviteMail(db, "not-an-email", "https://sq.test")).error, "Enter a valid email address.");
});

test("reminder: names the account and links sign-in and forgot-password", async () => {
  const db = makeDb(); addUser(db, "ann", "ann@example.com");
  const out = await A.reminderMail(db, "ann", "https://sq.test");
  assert.equal(out.to, "ann@example.com");
  assert.match(out.message.text, /signin\.html/);
  assert.match(out.message.text, /forgot\.html/);
  assert.equal(await A.reminderMail(db, "nobody", "https://sq.test"), null);
});
