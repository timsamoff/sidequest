// Polar purchases: webhook signature check, recording orders, claiming them by email, and
// refunds. Every database function takes a D1 database first, so the node tests can run the same code.

import { mail, formatAmount } from "./email.js";
import { planFor } from "./guilds.js";

const TOLERANCE_MS = 5 * 60 * 1000;
const enc = new TextEncoder();

function fromBase64(text) {
  const bin = atob(text);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// Secrets made since 8 September 2026 are Standard Webhooks (base64 after "whsec_"); older ones use
// the UTF-8 bytes of the whole string. Both are tried, as Polar's SDK does.
function secretKeys(secret) {
  const keys = [enc.encode(secret)];
  try { keys.unshift(fromBase64(secret.replace(/^whsec_/, ""))); } catch (e) { /* not base64 */ }
  return keys;
}

export async function verifyPolarSignature(headers, body, secret, now) {
  const id = headers.get("webhook-id"), ts = headers.get("webhook-timestamp"), sigs = headers.get("webhook-signature");
  if (!id || !ts || !sigs || !secret || !/^\d+$/.test(ts)) return false;
  if (Math.abs(now - Number(ts) * 1000) > TOLERANCE_MS) return false;
  const prefix = enc.encode(id + "." + ts + ".");
  const signed = new Uint8Array(prefix.length + body.length);
  signed.set(prefix);
  signed.set(body, prefix.length);
  const given = sigs.split(" ").filter((s) => s.startsWith("v1,")).map((s) => {
    try { return fromBase64(s.slice(3)); } catch (e) { return null; }
  }).filter(Boolean);
  for (const raw of secretKeys(secret)) {
    const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    for (const sig of given) {
      if (await crypto.subtle.verify("HMAC", key, sig, signed)) return true;
    }
  }
  return false;
}

// Links unclaimed purchases to the account with that email, then grants the paid plan for
// each one still paid. Safe to run again: the entitlement is unique per order.
function claimStatements(db, where, args, now) {
  return [
    db.prepare(
      "UPDATE purchase SET user_id = (SELECT id FROM \"user\" WHERE lower(email) = purchase.email), "
      + "updated_at = ? WHERE user_id IS NULL AND " + where
      + " AND EXISTS (SELECT 1 FROM \"user\" WHERE lower(email) = purchase.email)"
    ).bind(now, ...args),
    db.prepare(
      "INSERT OR IGNORE INTO entitlement (id, user_id, plan, status, source, source_ref, period_end, created_at, updated_at) "
      + "SELECT 'polar-' || order_id, user_id, 'paid', 'active', 'polar', order_id, NULL, ?, ? FROM purchase "
      + "WHERE source = 'polar' AND status = 'paid' AND user_id IS NOT NULL AND " + where
    ).bind(now, now, ...args)
  ];
}

export async function claimPurchases(db, user, now) {
  if (!user || !user.email) return;
  const email = String(user.email).toLowerCase();
  await db.batch(claimStatements(db, "email = ?", [email], now));
}

// Applies one verified Polar event. Returns what happened, for the response and the tests.
export async function applyPolarEvent(db, event, productId, now) {
  const order = event && event.data;
  if (!order || !order.id) return "ignored";
  if (event.type !== "order.paid" && event.type !== "order.refunded") return "ignored";
  if (!productId || order.product_id !== productId) return "other_product";
  // A partial refund only records its running total; an older delivery can't lower it.
  if (event.type === "order.refunded" && order.status !== "refunded") {
    const back = (order.refunded_amount || 0) + (order.refunded_tax_amount || 0);
    await db.prepare("UPDATE purchase SET refunded_amount = ?, updated_at = ? WHERE order_id = ? AND refunded_amount < ?")
      .bind(back, now, order.id, back).run();
    return "partial_refund";
  }
  const email = order.customer && order.customer.email ? String(order.customer.email).toLowerCase() : null;
  const status = event.type === "order.paid" ? "paid" : "refunded";
  const insert = db.prepare(
    "INSERT INTO purchase (order_id, source, email, product_id, status, amount, currency, user_id, created_at, updated_at) "
    + "VALUES (?, 'polar', ?, ?, ?, ?, ?, NULL, ?, ?) ON CONFLICT (order_id) DO "
    + (status === "paid" ? "NOTHING" : "UPDATE SET status = 'refunded', updated_at = excluded.updated_at")
  ).bind(order.id, email, order.product_id, status, order.total_amount == null ? null : order.total_amount,
    order.currency || null, now, now);
  const list = [insert, ...claimStatements(db, "order_id = ?", [order.id], now)];
  // A payment that arrives after its refund finds the purchase refunded, so it grants nothing.
  if (status === "refunded") {
    list.push(db.prepare(
      "UPDATE entitlement SET status = 'canceled', updated_at = ? WHERE source = 'polar' AND source_ref = ?"
    ).bind(now, order.id));
  }
  await db.batch(list);
  return status;
}

// Picks the email for an applied event, or null. before is the purchase row before the event, so
// repeat deliveries send nothing. A refund that leaves the account paid sends nothing either.
export async function polarEmail(db, result, orderId, before, base, now) {
  if (before && (result === "paid" || before.status === "refunded")) return null;
  if (result !== "paid" && result !== "refunded") return null;
  const row = await db.prepare("SELECT email, amount, currency, user_id FROM purchase WHERE order_id = ?").bind(orderId).first();
  if (!row) return null;
  const user = row.user_id ? await db.prepare('SELECT email, username, displayUsername, name FROM "user" WHERE id = ?').bind(row.user_id).first() : null;
  if (result === "paid") {
    if (user) return { to: user.email, message: mail.upgrade({ username: user.displayUsername || user.username || user.name, link: base + "/signin.html" }) };
    return row.email ? { to: row.email, message: mail.purchase({ link: base + "/join.html" }) } : null;
  }
  const amount = formatAmount(row.amount, row.currency);
  if (user) {
    if ((await planFor(db, row.user_id, now)) === "paid") return null;
    return { to: user.email, message: mail.refund({ amount, hadAccount: true }) };
  }
  return row.email ? { to: row.email, message: mail.refund({ amount, hadAccount: false }) } : null;
}

export async function polarWebhook(request, env, planRemoved) {
  const body = new Uint8Array(await request.arrayBuffer());
  if (!(await verifyPolarSignature(request.headers, body, env.POLAR_WEBHOOK_SECRET, Date.now()))) {
    return new Response("", { status: 403 });
  }
  let event;
  try { event = JSON.parse(new TextDecoder().decode(body)); } catch (e) { return new Response("", { status: 400 }); }
  const orderId = event && event.data && event.data.id;
  const before = orderId ? await env.DB.prepare("SELECT status FROM purchase WHERE order_id = ?").bind(orderId).first() : null;
  const result = await applyPolarEvent(env.DB, event, env.POLAR_PRODUCT_ID, Date.now());
  console.log("polar webhook", event.type, orderId, result);
  if (result === "refunded" && planRemoved) {
    const bought = await env.DB.prepare("SELECT user_id FROM purchase WHERE order_id = ?").bind(orderId).first();
    if (bought && bought.user_id) await planRemoved(bought.user_id);
  }
  // The plan change is already applied, so a failed email is logged, not retried.
  const out = orderId ? await polarEmail(env.DB, result, orderId, before, env.BASE_URL, Date.now()) : null;
  if (out) {
    try {
      await mail.send(env, out.to, out.message);
      console.log("polar email sent", orderId, out.message.subject);
    } catch (e) {
      console.log("polar email failed", orderId, e.message);
    }
  }
  return new Response("", { status: 202 });
}
