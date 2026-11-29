// Run with: node --test server/test/payments.test.mjs (from the repo root). Uses node's SQLite behind a minimal D1 look-alike.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import * as P from "../src/payments.js";
import { planFor } from "../src/guilds.js";

const NOW = 1800000000000, PRODUCT = "3e3f988d-992a-43c9-a185-cc1e0a63d641";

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

function addUser(db, id, email, verified) {
  db.raw.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, 0, 0)')
    .run(id, id, email, verified === false ? 0 : 1);
  return { id, email };
}

function event(type, orderId, opts) {
  const o = opts || {};
  return {
    type, timestamp: "2026-11-24T00:00:00Z", api_version: "2026-10",
    data: {
      id: orderId, status: o.status || (type === "order.paid" ? "paid" : "refunded"),
      product_id: o.product || PRODUCT, total_amount: 500, currency: "usd",
      customer: { email: o.email || "Ann@Example.com" }
    }
  };
}

const plan = (db, id) => planFor(db, id, NOW);
const purchase = (db, id) => db.raw.prepare("SELECT * FROM purchase WHERE order_id = ?").get(id);
const entitlements = (db) => db.raw.prepare("SELECT * FROM entitlement").all();

// Signs the way Polar does with a Standard Webhooks secret, or with the older UTF-8 key.
async function sign(secret, id, ts, body, legacy) {
  const key = legacy ? new TextEncoder().encode(secret) : Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(id + "." + ts + "." + body));
  return "v1," + Buffer.from(sig).toString("base64");
}

const SECRET = "whsec_" + Buffer.from("0123456789abcdef0123456789abcdef").toString("base64");

async function check(secret, signWith, body, tsOffsetSec, legacy) {
  const ts = String(Math.floor(NOW / 1000) + (tsOffsetSec || 0));
  const headers = new Headers({
    "webhook-id": "msg_1", "webhook-timestamp": ts,
    "webhook-signature": await sign(signWith, "msg_1", ts, body, legacy)
  });
  return P.verifyPolarSignature(headers, new TextEncoder().encode(body), secret, NOW);
}

test("signature: a good Standard Webhooks signature passes", async () => {
  assert.equal(await check(SECRET, SECRET, '{"a":1}'), true);
});

test("signature: an older secret signed with its UTF-8 bytes passes", async () => {
  assert.equal(await check(SECRET, SECRET, '{"a":1}', 0, true), true);
});

test("signature: wrong secret, changed body, old timestamp, and missing headers fail", async () => {
  const other = "whsec_" + Buffer.from("another secret, thirty-two bytes").toString("base64");
  assert.equal(await check(SECRET, other, '{"a":1}'), false);
  const ts = String(Math.floor(NOW / 1000));
  const headers = new Headers({ "webhook-id": "msg_1", "webhook-timestamp": ts, "webhook-signature": await sign(SECRET, "msg_1", ts, '{"a":1}') });
  assert.equal(await P.verifyPolarSignature(headers, new TextEncoder().encode('{"a":2}'), SECRET, NOW), false);
  assert.equal(await check(SECRET, SECRET, '{"a":1}', -600), false);
  assert.equal(await check(SECRET, SECRET, '{"a":1}', 600), false);
  assert.equal(await P.verifyPolarSignature(new Headers(), new TextEncoder().encode("{}"), SECRET, NOW), false);
  assert.equal(await check("", SECRET, '{"a":1}'), false);
});

test("an order for another product changes nothing", async () => {
  const db = makeDb(); addUser(db, "ann", "ann@example.com");
  assert.equal(await P.applyPolarEvent(db, event("order.paid", "o1", { product: "other" }), PRODUCT, NOW), "other_product");
  assert.equal(purchase(db, "o1"), undefined);
  assert.equal(await plan(db, "ann"), "free");
});

test("sign up before buying: the payment grants the plan at once", async () => {
  const db = makeDb(); addUser(db, "ann", "ann@example.com");
  assert.equal(await P.applyPolarEvent(db, event("order.paid", "o1"), PRODUCT, NOW), "paid");
  assert.equal(purchase(db, "o1").user_id, "ann");
  assert.equal(purchase(db, "o1").email, "ann@example.com");
  assert.equal(await plan(db, "ann"), "paid");
  const e = entitlements(db)[0];
  assert.deepEqual([e.plan, e.status, e.source, e.source_ref, e.period_end], ["paid", "active", "polar", "o1", null]);
});

test("buy before sign-up: the purchase waits and is claimed by an account with that email", async () => {
  const db = makeDb();
  await P.applyPolarEvent(db, event("order.paid", "o1"), PRODUCT, NOW);
  assert.equal(purchase(db, "o1").user_id, null);
  assert.equal(entitlements(db).length, 0);
  const ann = addUser(db, "ann", "ann@example.com");
  await P.claimPurchases(db, ann, NOW);
  assert.equal(await plan(db, "ann"), "paid");
});

// Emails are never confirmed (Tim, 2026-11-25), so an unconfirmed account still claims its purchase.
test("an unconfirmed email still claims a purchase", async () => {
  const db = makeDb();
  await P.applyPolarEvent(db, event("order.paid", "o1"), PRODUCT, NOW);
  const ann = addUser(db, "ann", "ann@example.com", false);
  await P.claimPurchases(db, ann, NOW);
  assert.equal(purchase(db, "o1").user_id, "ann");
  assert.equal(await plan(db, "ann"), "paid");
});

test("a repeat delivery and a repeat claim change nothing", async () => {
  const db = makeDb(); const ann = addUser(db, "ann", "ann@example.com");
  await P.applyPolarEvent(db, event("order.paid", "o1"), PRODUCT, NOW);
  await P.applyPolarEvent(db, event("order.paid", "o1"), PRODUCT, NOW + 1000);
  await P.claimPurchases(db, ann, NOW + 2000);
  assert.equal(entitlements(db).length, 1);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM purchase").get().n, 1);
});

test("a full refund removes the plan; a partial refund does not", async () => {
  const db = makeDb(); addUser(db, "ann", "ann@example.com");
  await P.applyPolarEvent(db, event("order.paid", "o1"), PRODUCT, NOW);
  assert.equal(await P.applyPolarEvent(db, event("order.refunded", "o1", { status: "partially_refunded" }), PRODUCT, NOW), "partial_refund");
  assert.equal(await plan(db, "ann"), "paid");
  assert.equal(await P.applyPolarEvent(db, event("order.refunded", "o1"), PRODUCT, NOW), "refunded");
  assert.equal(purchase(db, "o1").status, "refunded");
  assert.equal(entitlements(db)[0].status, "canceled");
  assert.equal(await plan(db, "ann"), "free");
});

test("a refund that arrives before its payment stays refunded", async () => {
  const db = makeDb(); const ann = addUser(db, "ann", "ann@example.com");
  await P.applyPolarEvent(db, event("order.refunded", "o1"), PRODUCT, NOW);
  await P.applyPolarEvent(db, event("order.paid", "o1"), PRODUCT, NOW + 1000);
  await P.claimPurchases(db, ann, NOW + 2000);
  assert.equal(purchase(db, "o1").status, "refunded");
  assert.equal(entitlements(db).length, 0);
  assert.equal(await plan(db, "ann"), "free");
});

test("a refunded purchase made before sign-up grants nothing when claimed", async () => {
  const db = makeDb();
  await P.applyPolarEvent(db, event("order.paid", "o1"), PRODUCT, NOW);
  await P.applyPolarEvent(db, event("order.refunded", "o1"), PRODUCT, NOW);
  const ann = addUser(db, "ann", "ann@example.com");
  await P.claimPurchases(db, ann, NOW);
  assert.equal(await plan(db, "ann"), "free");
});

test("other event types are ignored", async () => {
  const db = makeDb();
  assert.equal(await P.applyPolarEvent(db, event("order.created", "o1"), PRODUCT, NOW), "ignored");
  assert.equal(purchase(db, "o1"), undefined);
});

test("a partial refund records the running total with tax and keeps the plan", async () => {
  const db = makeDb(); addUser(db, "ann", "ann@example.com");
  await P.applyPolarEvent(db, event("order.paid", "o1"), PRODUCT, NOW);
  const part = (amount, tax) => {
    const ev = event("order.refunded", "o1", { status: "partially_refunded" });
    Object.assign(ev.data, { refunded_amount: amount, refunded_tax_amount: tax });
    return P.applyPolarEvent(db, ev, PRODUCT, NOW);
  };
  assert.equal(await part(200, 15), "partial_refund");
  assert.equal(purchase(db, "o1").refunded_amount, 215);
  await part(300, 20);
  await part(200, 15); // an older delivery arriving late
  assert.equal(purchase(db, "o1").refunded_amount, 320);
  assert.equal(purchase(db, "o1").status, "paid");
  assert.equal(await plan(db, "ann"), "paid");
});

test("a partial refund for an unknown order records nothing", async () => {
  const db = makeDb();
  const ev = event("order.refunded", "o9", { status: "partially_refunded" });
  ev.data.refunded_amount = 100;
  assert.equal(await P.applyPolarEvent(db, ev, PRODUCT, NOW), "partial_refund");
  assert.equal(purchase(db, "o9"), undefined);
});

// Applies an event the way polarWebhook does and returns the email it would send, or null.
async function deliver(db, ev, now) {
  const before = db.raw.prepare("SELECT status FROM purchase WHERE order_id = ?").get(ev.data.id) || null;
  const result = await P.applyPolarEvent(db, ev, PRODUCT, now || NOW);
  return P.polarEmail(db, result, ev.data.id, before, "https://sq.test", now || NOW);
}

test("email: a purchase on an existing account sends the upgrade email, once", async () => {
  const db = makeDb(); addUser(db, "ann", "ann@example.com");
  const out = await deliver(db, event("order.paid", "o1"));
  assert.equal(out.to, "ann@example.com");
  assert.equal(out.message.subject, "Your Sidequest upgrade");
  assert.match(out.message.text, /Sign in to Sidequest:\nhttps:\/\/sq\.test\/signin\.html/);
  assert.equal(await deliver(db, event("order.paid", "o1"), NOW + 1000), null);
});

test("email: a purchase with no account sends the sign-up email", async () => {
  const db = makeDb();
  const out = await deliver(db, event("order.paid", "o1"));
  assert.equal(out.to, "ann@example.com");
  assert.equal(out.message.subject, "Your Sidequest purchase");
  assert.match(out.message.text, /https:\/\/sq\.test\/join\.html/);
});

test("email: a full refund sends one refund email with the amount; repeats send none", async () => {
  const db = makeDb(); addUser(db, "ann", "ann@example.com");
  await deliver(db, event("order.paid", "o1"));
  assert.equal(await deliver(db, event("order.refunded", "o1", { status: "partially_refunded" })), null);
  const out = await deliver(db, event("order.refunded", "o1"));
  assert.equal(out.message.subject, "Your Sidequest refund");
  assert.match(out.message.text, /of \$5\.00 has been refunded in full/);
  assert.match(out.message.text, /back on the free plan/);
  assert.equal(await deliver(db, event("order.refunded", "o1"), NOW + 1000), null);
});

test("email: a refund that leaves the account paid sends nothing", async () => {
  const db = makeDb(); addUser(db, "ann", "ann@example.com");
  await deliver(db, event("order.paid", "o1"));
  await deliver(db, event("order.paid", "o2"));
  assert.equal(await deliver(db, event("order.refunded", "o1")), null);
  assert.equal(await plan(db, "ann"), "paid");
});

test("email: a refund before sign-up sends the no-account refund email", async () => {
  const db = makeDb();
  await deliver(db, event("order.paid", "o1"));
  const out = await deliver(db, event("order.refunded", "o1"));
  assert.equal(out.to, "ann@example.com");
  assert.match(out.message.text, /won’t add the paid plan/);
});
