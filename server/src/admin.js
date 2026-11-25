// Data for the account and admin pages. Every database function takes a D1 database first, so the
// node tests can run the same code. Role checks happen in index.js before any of these run.
import { planFor } from "./guilds.js";

// What the account page shows: the plan, its purchases, guild count, and how the person signs in.
export async function accountInfo(db, user, now) {
  const [plan, purchases, guilds, methods] = await Promise.all([
    planFor(db, user.id, now),
    db.prepare("SELECT order_id, status, amount, currency, created_at FROM purchase WHERE user_id = ? ORDER BY created_at DESC")
      .bind(user.id).all(),
    db.prepare("SELECT COUNT(*) AS n FROM guild_member WHERE user_id = ?").bind(user.id).first(),
    db.prepare('SELECT DISTINCT "providerId" AS p FROM "account" WHERE "userId" = ?').bind(user.id).all()
  ]);
  return {
    plan: plan,
    purchases: purchases.results,
    guilds: guilds ? guilds.n : 0,
    google: methods.results.some((r) => r.p === "google"),
    password: methods.results.some((r) => r.p === "credential")
  };
}

export async function listUsers(db, now) {
  const rows = await db.prepare(
    'SELECT u.id, u.email, u.name, u.username, u.role, u."createdAt" AS created, '
    + '(SELECT MAX(s."createdAt") FROM "session" s WHERE s."userId" = u.id) AS last_sign_in, '
    + '(SELECT COUNT(*) FROM "session" s WHERE s."userId" = u.id) AS sessions, '
    + "(SELECT COUNT(*) FROM guild_member g WHERE g.user_id = u.id) AS guilds, "
    + '(SELECT 1 FROM "account" a WHERE a."userId" = u.id AND a."providerId" = \'google\' LIMIT 1) AS google, '
    + '(SELECT 1 FROM "account" a WHERE a."userId" = u.id AND a."providerId" = \'credential\' LIMIT 1) AS password, '
    + "(SELECT 1 FROM entitlement e WHERE e.user_id = u.id AND e.plan = 'paid' AND "
    + "((e.status = 'active' AND (e.period_end IS NULL OR e.period_end > ?)) OR e.status = 'grace') LIMIT 1) AS paid "
    + 'FROM "user" u ORDER BY u."createdAt" DESC'
  ).bind(now).all();
  return rows.results.map((r) => ({
    id: r.id, email: r.email, name: r.name, username: r.username, admin: r.role === "admin", created: r.created,
    lastSignIn: r.last_sign_in, sessions: r.sessions, guilds: r.guilds, google: !!r.google, password: !!r.password,
    plan: r.paid ? "paid" : "free"
  }));
}

export async function listPurchases(db) {
  const rows = await db.prepare(
    "SELECT order_id, source, email, status, amount, currency, user_id, created_at FROM purchase ORDER BY created_at DESC"
  ).all();
  return rows.results;
}

// Giving paid adds or revives one manual entitlement. Removing paid cancels every active paid
// entitlement the person has, including a purchase's, so the admin's choice always wins.
export async function setPaid(db, userId, paid, now) {
  const user = await db.prepare('SELECT id FROM "user" WHERE id = ?').bind(userId).first();
  if (!user) return false;
  if (paid) {
    await db.prepare(
      "INSERT INTO entitlement (id, user_id, plan, status, source, source_ref, period_end, created_at, updated_at) "
      + "VALUES (?, ?, 'paid', 'active', 'manual', ?, NULL, ?, ?) "
      + "ON CONFLICT (id) DO UPDATE SET status = 'active', updated_at = excluded.updated_at"
    ).bind("manual-" + userId, userId, userId, now, now).run();
  } else {
    await db.prepare(
      "UPDATE entitlement SET status = 'canceled', updated_at = ? WHERE user_id = ? AND plan = 'paid' AND status IN ('active', 'grace')"
    ).bind(now, userId).run();
  }
  return true;
}
