// Data for the account and admin pages. Every database function takes a D1 database first, so the
// node tests can run the same code. Role checks happen in index.js before any of these run.
import { planFor, transferGuild, GuildError } from "./guilds.js";
import { mail } from "./email.js";

// An admin invite. Sign-up is open, so the link is the join page and it doesn't expire.
export async function inviteMail(db, email, base) {
  const to = String(email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(to)) return { error: "Enter a valid email address." };
  const taken = await db.prepare('SELECT 1 AS x FROM "user" WHERE lower(email) = ?').bind(to).first();
  if (taken) return { error: "That email already has an account." };
  return { to, message: mail.invite({ link: base + "/join.html" }) };
}

export async function reminderMail(db, userId, base) {
  const u = await db.prepare('SELECT email, username, displayUsername, name FROM "user" WHERE id = ?').bind(userId).first();
  if (!u) return null;
  return { to: u.email, message: mail.reminder({ username: u.displayUsername || u.username || u.name,
    link: base + "/signin.html", forgotLink: base + "/forgot.html" }) };
}

// What the account page shows: the plan, its purchases, and the guild count.
export async function accountInfo(db, user, now) {
  const [plan, purchases, guilds] = await Promise.all([
    planFor(db, user.id, now),
    db.prepare("SELECT order_id, status, amount, refunded_amount, currency, created_at FROM purchase WHERE user_id = ? ORDER BY created_at DESC")
      .bind(user.id).all(),
    db.prepare("SELECT COUNT(*) AS n FROM guild_member WHERE user_id = ?").bind(user.id).first()
  ]);
  return {
    plan: plan,
    purchases: purchases.results,
    guilds: guilds ? guilds.n : 0
  };
}

export async function listUsers(db, now) {
  const rows = await db.prepare(
    'SELECT u.id, u.email, u.name, COALESCE(u."displayUsername", u.username) AS username, u.role, u."createdAt" AS created, '
    + '(SELECT MAX(s."createdAt") FROM "session" s WHERE s."userId" = u.id) AS last_sign_in, '
    + '(SELECT COUNT(*) FROM "session" s WHERE s."userId" = u.id) AS sessions, '
    + "(SELECT COUNT(*) FROM guild_member g WHERE g.user_id = u.id) AS guilds, "
    + "(SELECT old_value FROM user_history h WHERE h.user_id = u.id AND h.field = 'username' ORDER BY h.changed_at DESC, h.id DESC LIMIT 1) AS prev_username, "
    + "(SELECT old_value FROM user_history h WHERE h.user_id = u.id AND h.field = 'name' ORDER BY h.changed_at DESC, h.id DESC LIMIT 1) AS prev_name, "
    + "(SELECT 1 FROM entitlement e WHERE e.user_id = u.id AND e.plan = 'paid' AND "
    + "((e.status = 'active' AND (e.period_end IS NULL OR e.period_end > ?)) OR e.status = 'grace') LIMIT 1) AS paid "
    + 'FROM "user" u ORDER BY u."createdAt" DESC'
  ).bind(now).all();
  const led = await ledGuilds(db);
  return rows.results.map((r) => ({
    id: r.id, email: r.email, name: r.name, username: r.username, admin: r.role === "admin", created: r.created,
    lastSignIn: r.last_sign_in, sessions: r.sessions, guilds: r.guilds,
    previousUsername: r.prev_username || "", previousName: r.prev_name || "",
    plan: r.paid ? "paid" : "free", led: led.get(r.id) || []
  }));
}

// Each Guildmaster's shared guilds, with the other members' ids so an admin can pick a successor.
async function ledGuilds(db) {
  const rows = await db.prepare(
    "SELECT g.id, g.name, m.user_id, m.role FROM guild g JOIN guild_member m ON m.guild_id = g.id "
    + "WHERE g.personal_for IS NULL ORDER BY g.name, g.id, m.joined_at"
  ).all();
  const guilds = new Map(), led = new Map();
  for (const r of rows.results) {
    const g = guilds.get(r.id) || { id: r.id, name: r.name, master: null, members: [] };
    guilds.set(r.id, g);
    if (r.role === "guildmaster") g.master = r.user_id; else g.members.push(r.user_id);
  }
  for (const g of guilds.values()) {
    if (!led.has(g.master)) led.set(g.master, []);
    led.get(g.master).push({ id: g.id, name: g.name, members: g.members });
  }
  return led;
}

// Hands a guild to another member for a team that can't do it in the app. Returns the two emails to send.
export async function transferByAdmin(db, fromId, guildId, toId, base, now) {
  try { await transferGuild(db, { id: fromId }, guildId, toId); }
  catch (e) { if (e instanceof GuildError) return { error: e.message, status: e.status }; throw e; }
  const guild = await db.prepare("SELECT name FROM guild WHERE id = ?").bind(guildId).first();
  const person = (id) => db.prepare('SELECT email, name, username, displayUsername FROM "user" WHERE id = ?').bind(id).first();
  const from = await person(fromId), to = await person(toId);
  const toName = to.name || to.displayUsername || to.username || String(to.email).split("@")[0];
  const free = (await planFor(db, toId, now)) !== "paid";
  return { mails: [
    { to: from.email, message: mail.transferFrom({ guild: guild.name, to: toName }) },
    { to: to.email, message: mail.transferTo({ guild: guild.name, free, link: base + "/signin.html" }) }
  ] };
}

export async function listPurchases(db) {
  const rows = await db.prepare(
    "SELECT order_id, source, email, status, amount, refunded_amount, currency, user_id, created_at FROM purchase ORDER BY created_at DESC"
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

const USERNAME_RE = /^[a-zA-Z0-9_.]{3,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// An admin's edit of another account. Returns { ok } or { error, field } for the page to show. An
// admin can't remove their own admin role, so the last admin can't lock everyone out.
export async function updateUserInfo(db, actorId, userId, input, now) {
  const user = await db.prepare('SELECT id, role FROM "user" WHERE id = ?').bind(userId).first();
  if (!user) return { error: "That account no longer exists." };
  const username = String(input.username || "").trim();
  const name = String(input.name || "").trim();
  const email = String(input.email || "").trim().toLowerCase();
  if (username && !USERNAME_RE.test(username)) return { error: "Usernames are 3-32 letters, numbers, periods, or underscores.", field: "username" };
  if (name.length > 60) return { error: "Display names can have up to 60 characters.", field: "name" };
  if (!EMAIL_RE.test(email)) return { error: "Enter a valid email address.", field: "email" };
  if (userId === actorId && input.admin === false) return { error: "You can’t remove your own admin role.", field: "admin" };
  const lower = username ? username.toLowerCase() : null;
  if (lower) {
    const taken = await db.prepare('SELECT 1 FROM "user" WHERE username = ? AND id != ?').bind(lower, userId).first();
    if (taken) return { error: "Another account has that username.", field: "username" };
  }
  const used = await db.prepare('SELECT 1 FROM "user" WHERE lower(email) = ? AND id != ?').bind(email, userId).first();
  if (used) return { error: "Another account uses that email.", field: "email" };
  await recordChanges(db, userId, await currentRow(db, userId), { displayUsername: username, name, email }, actorId, now);
  await db.prepare('UPDATE "user" SET username = ?, "displayUsername" = ?, name = ?, email = ?, role = ?, "updatedAt" = ? WHERE id = ?')
    .bind(lower, username || null, name, email, input.admin ? "admin" : "user", new Date(now).toISOString(), userId).run();
  return { ok: true };
}

// Writes one history row per changed field. `current` is the row before the change; `next` holds only
// the fields being set. Usernames compare by their displayed form, so a case change is recorded too.
export async function recordChanges(db, userId, current, next, by, now) {
  const before = {
    username: current.displayUsername || current.username || "",
    name: current.name || "",
    email: (current.email || "").toLowerCase()
  };
  const after = {};
  if ("displayUsername" in next || "username" in next) after.username = next.displayUsername || next.username || "";
  if ("name" in next) after.name = next.name || "";
  if ("email" in next) after.email = (next.email || "").toLowerCase();
  const rows = Object.keys(after).filter((f) => after[f] !== before[f]);
  for (const f of rows) {
    await db.prepare("INSERT INTO user_history (user_id, field, old_value, new_value, changed_by, changed_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(userId, f, before[f] || null, after[f] || null, by || null, now).run();
  }
  return rows.length;
}

export async function currentRow(db, userId) {
  return db.prepare('SELECT username, "displayUsername", name, email FROM "user" WHERE id = ?').bind(userId).first();
}
