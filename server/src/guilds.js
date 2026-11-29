// Guild rules: personal guilds, membership, invites, and the free and paid limits. Every function takes a
// D1 database first, so the same code runs in the Worker and in the node tests.

export class GuildError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Quiet server-side caps against bugs and abuse; the app shows no limit to people.
export const MAX_OWN_GUILDS = 300;
export const MAX_JOINED_GUILDS = 300;
export const INVITE_DEFAULT_DAYS = 7;
export const INVITE_MAX_DAYS = 30;
const DAY = 86400000;

function fail(status, code, message) {
  throw new GuildError(status, code, message);
}

function cleanName(value) {
  const name = String(value == null ? "" : value).trim();
  if (!name || name.length > 60) fail(400, "bad_name", "A guild name takes 1 to 60 characters.");
  return name;
}

function cleanColor(value) {
  if (value == null || value === "") return null;
  if (!/^[a-z][a-z0-9-]{0,23}$/.test(String(value))) fail(400, "bad_color", "That color is not allowed.");
  return String(value);
}

async function sha256(text) {
  const bytes = new TextEncoder().encode(text);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
}

function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function guildRow(r) {
  return { id: r.id, name: r.name, color: r.color, personal: !!r.personal_for, role: r.role, joinedAt: r.joined_at, guildmaster: r.gm_name || "" };
}

// A person is paid while a paid entitlement is active and in period, or in its grace period.
export async function planFor(db, userId, now) {
  const row = await db.prepare(
    "SELECT 1 AS paid FROM entitlement WHERE user_id = ? AND plan = 'paid' AND "
    + "((status = 'active' AND (period_end IS NULL OR period_end > ?)) OR status = 'grace') LIMIT 1"
  ).bind(userId, now).first();
  return row ? "paid" : "free";
}

export async function ensurePersonalGuild(db, user, now) {
  const found = await db.prepare("SELECT id FROM guild WHERE personal_for = ?").bind(user.id).first();
  if (found) return found.id;
  const id = crypto.randomUUID();
  await db.prepare("INSERT OR IGNORE INTO guild (id, name, color, personal_for, created_by, created_at) VALUES (?, 'My guild', NULL, ?, ?, ?)")
    .bind(id, user.id, user.id, now).run();
  const guild = await db.prepare("SELECT id FROM guild WHERE personal_for = ?").bind(user.id).first();
  await db.prepare("INSERT OR IGNORE INTO guild_member (guild_id, user_id, role, joined_at) VALUES (?, ?, 'guildmaster', ?)")
    .bind(guild.id, user.id, now).run();
  return guild.id;
}

export async function listGuilds(db, userId) {
  const res = await db.prepare(
    "SELECT g.id, g.name, g.color, g.personal_for, m.role, m.joined_at, "
    // The Guildmaster's display name, falling back to the username, for the guild switcher.
    + "(SELECT COALESCE(NULLIF(u.name, ''), u.displayUsername, u.username) FROM guild_member gm JOIN \"user\" u ON u.id = gm.user_id "
    + "WHERE gm.guild_id = g.id AND gm.role = 'guildmaster' LIMIT 1) AS gm_name FROM guild_member m "
    + "JOIN guild g ON g.id = m.guild_id WHERE m.user_id = ? "
    + "ORDER BY (g.personal_for IS NULL), CASE m.role WHEN 'guildmaster' THEN 0 ELSE 1 END, g.name"
  ).bind(userId).all();
  return res.results.map(guildRow);
}

async function membership(db, guildId, userId) {
  return db.prepare(
    "SELECT m.role, g.personal_for, g.name FROM guild_member m JOIN guild g ON g.id = m.guild_id WHERE m.guild_id = ? AND m.user_id = ?"
  ).bind(guildId, userId).first();
}

// A person's role in a guild and whether it is their personal guild, or null when they are not a member.
export async function memberInfo(db, guildId, userId) {
  const m = await membership(db, guildId, userId);
  return m ? { role: m.role, personal: !!m.personal_for } : null;
}

// The role a person holds in a guild, or null when they are not a member.
export async function roleIn(db, guildId, userId) {
  const m = await membership(db, guildId, userId);
  return m ? m.role : null;
}

async function requireMember(db, guildId, userId) {
  const m = await membership(db, guildId, userId);
  if (!m) fail(404, "no_guild", "That guild was not found.");
  return m;
}

async function requireGuildmaster(db, guildId, userId) {
  const m = await requireMember(db, guildId, userId);
  if (m.role !== "guildmaster") fail(403, "not_guildmaster", "Only the Guildmaster can do that.");
  return m;
}

export async function createGuild(db, user, input, now) {
  if ((await planFor(db, user.id, now)) !== "paid") fail(402, "paid_only", "More than one guild needs a paid plan.");
  const name = cleanName(input && input.name);
  const color = cleanColor(input && input.color);
  const own = await db.prepare(
    "SELECT COUNT(*) AS n FROM guild_member m JOIN guild g ON g.id = m.guild_id WHERE m.user_id = ? AND m.role = 'guildmaster' AND g.personal_for IS NULL"
  ).bind(user.id).first();
  if (own.n >= MAX_OWN_GUILDS) fail(429, "guild_limit", "That is the most guilds one account can have.");
  const id = crypto.randomUUID();
  await db.batch([
    db.prepare("INSERT INTO guild (id, name, color, personal_for, created_by, created_at) VALUES (?, ?, ?, NULL, ?, ?)").bind(id, name, color, user.id, now),
    db.prepare("INSERT INTO guild_member (guild_id, user_id, role, joined_at) VALUES (?, ?, 'guildmaster', ?)").bind(id, user.id, now)
  ]);
  return { id, name, color, personal: false, role: "guildmaster", joinedAt: now };
}

export async function updateGuild(db, user, guildId, input) {
  await requireGuildmaster(db, guildId, user.id);
  const sets = [], args = [];
  if (input && input.name !== undefined) { sets.push("name = ?"); args.push(cleanName(input.name)); }
  if (input && input.color !== undefined) { sets.push("color = ?"); args.push(cleanColor(input.color)); }
  if (!sets.length) fail(400, "nothing_to_change", "Give a name or a color.");
  await db.prepare("UPDATE guild SET " + sets.join(", ") + " WHERE id = ?").bind(...args, guildId).run();
  const g = await db.prepare("SELECT id, name, color, personal_for FROM guild WHERE id = ?").bind(guildId).first();
  return { id: g.id, name: g.name, color: g.color, personal: !!g.personal_for };
}

export async function createInvite(db, user, guildId, options, now) {
  const m = await requireGuildmaster(db, guildId, user.id);
  if (m.personal_for) fail(400, "personal_guild", "A personal guild has no invites.");
  if ((await planFor(db, user.id, now)) !== "paid") fail(402, "paid_only", "Inviting Adventurers needs a paid plan.");
  const days = options && options.days != null ? Number(options.days) : INVITE_DEFAULT_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > INVITE_MAX_DAYS) fail(400, "bad_days", "An invite lasts 1 to " + INVITE_MAX_DAYS + " days.");
  const token = newToken();
  const id = crypto.randomUUID();
  const expiresAt = now + days * DAY;
  await db.prepare(
    "INSERT INTO guild_invite (id, guild_id, token_hash, created_by, created_at, expires_at, single_use) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, guildId, await sha256(token), user.id, now, expiresAt, options && options.singleUse ? 1 : 0).run();
  return { id, token, expiresAt, singleUse: !!(options && options.singleUse) };
}

export async function listInvites(db, user, guildId, now) {
  await requireGuildmaster(db, guildId, user.id);
  const res = await db.prepare(
    "SELECT id, created_at, expires_at, single_use FROM guild_invite WHERE guild_id = ? AND revoked_at IS NULL AND expires_at > ? "
    + "AND NOT (single_use = 1 AND used_at IS NOT NULL) ORDER BY created_at DESC"
  ).bind(guildId, now).all();
  return res.results.map((r) => ({ id: r.id, createdAt: r.created_at, expiresAt: r.expires_at, singleUse: !!r.single_use }));
}

export async function revokeInvite(db, user, guildId, inviteId, now) {
  await requireGuildmaster(db, guildId, user.id);
  const res = await db.prepare("UPDATE guild_invite SET revoked_at = ? WHERE id = ? AND guild_id = ? AND revoked_at IS NULL")
    .bind(now, inviteId, guildId).run();
  if (!res.meta.changes) fail(404, "no_invite", "That invite was not found.");
}

// A guild takes new members only while its Guildmaster is paid; unexpired links work again if they repay.
async function requireOpenGuild(db, guildId, now) {
  const gm = await db.prepare("SELECT user_id FROM guild_member WHERE guild_id = ? AND role = 'guildmaster' LIMIT 1").bind(guildId).first();
  if (!gm || (await planFor(db, gm.user_id, now)) !== "paid") {
    fail(403, "guild_closed", "This guild isn’t taking new adventurers right now. Reach out to the Guildmaster for assistance.");
  }
}

// What an invite link leads to, shown before joining; needs no sign-in, since only the link's holder has the token.
export async function previewInvite(db, token, now) {
  if (!token || typeof token !== "string") fail(400, "bad_token", "An invite token is needed.");
  const inv = await db.prepare(
    "SELECT i.guild_id, i.expires_at, i.single_use, i.used_at, i.revoked_at, g.name, g.color, "
    + "(SELECT COALESCE(NULLIF(u.name, ''), u.displayUsername, u.username) FROM guild_member gm JOIN \"user\" u ON u.id = gm.user_id "
    + "WHERE gm.guild_id = g.id AND gm.role = 'guildmaster' LIMIT 1) AS gm_name "
    + "FROM guild_invite i JOIN guild g ON g.id = i.guild_id WHERE i.token_hash = ?"
  ).bind(await sha256(token)).first();
  if (!inv) fail(404, "no_invite", "That invite link is not valid.");
  const status = inv.revoked_at ? "revoked" : inv.expires_at <= now ? "expired" : inv.single_use && inv.used_at ? "used" : "ok";
  if (status === "ok") await requireOpenGuild(db, inv.guild_id, now);
  return { guild: { id: inv.guild_id, name: inv.name, color: inv.color, guildmaster: inv.gm_name || "" }, status: status };
}

// A fixed-window counter in Better Auth's rateLimit table. Returns true when `key` is over `max` in this window.
export async function overLimit(db, key, max, windowMs, now) {
  const row = await db.prepare('SELECT count, lastRequest FROM "rateLimit" WHERE key = ?').bind(key).first();
  if (!row || now - row.lastRequest > windowMs) {
    await db.prepare('INSERT INTO "rateLimit" (id, key, count, lastRequest) VALUES (?, ?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = 1, lastRequest = excluded.lastRequest')
      .bind(crypto.randomUUID(), key, now).run();
    return false;
  }
  if (row.count >= max) return true;
  await db.prepare('UPDATE "rateLimit" SET count = count + 1 WHERE key = ?').bind(key).run();
  return false;
}

export async function acceptInvite(db, user, token, now) {
  if (!token || typeof token !== "string") fail(400, "bad_token", "An invite token is needed.");
  const inv = await db.prepare(
    "SELECT i.id, i.guild_id, i.expires_at, i.single_use, i.used_at, i.revoked_at, g.name, g.color FROM guild_invite i JOIN guild g ON g.id = i.guild_id WHERE i.token_hash = ?"
  ).bind(await sha256(token)).first();
  if (!inv) fail(404, "no_invite", "That invite link is not valid.");
  if (inv.revoked_at) fail(410, "invite_revoked", "That invite was canceled.");
  if (inv.expires_at <= now) fail(410, "invite_expired", "That invite has expired.");
  if (inv.single_use && inv.used_at) fail(410, "invite_used", "That invite was already used.");
  const guild = { id: inv.guild_id, name: inv.name, color: inv.color, personal: false };
  if (await membership(db, inv.guild_id, user.id)) return Object.assign({ alreadyMember: true }, guild);
  await requireOpenGuild(db, inv.guild_id, now);
  const joined = await db.prepare(
    "SELECT COUNT(*) AS n FROM guild_member m JOIN guild g ON g.id = m.guild_id WHERE m.user_id = ? AND m.role = 'member' AND g.personal_for IS NULL"
  ).bind(user.id).first();
  const plan = await planFor(db, user.id, now);
  if (plan !== "paid" && joined.n >= 1) fail(402, "free_join_limit", "A free plan can join one guild by invite.");
  if (joined.n >= MAX_JOINED_GUILDS) fail(429, "guild_limit", "That is the most guilds one account can join.");
  if (inv.single_use) {
    const claim = await db.prepare(
      "UPDATE guild_invite SET used_at = ?, used_by = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?"
    ).bind(now, user.id, inv.id, now).run();
    if (!claim.meta.changes) fail(410, "invite_used", "That invite was already used.");
  }
  await db.prepare("INSERT OR IGNORE INTO guild_member (guild_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)")
    .bind(inv.guild_id, user.id, now).run();
  return Object.assign({ alreadyMember: false }, guild);
}

export async function listMembers(db, user, guildId) {
  const me = await requireMember(db, guildId, user.id);
  const res = await db.prepare(
    "SELECT u.id, u.name, u.email, u.displayUsername, u.username, m.role, m.joined_at FROM guild_member m JOIN \"user\" u ON u.id = m.user_id "
    + "WHERE m.guild_id = ? ORDER BY (m.role = 'guildmaster') DESC, m.joined_at"
  ).bind(guildId).all();
  return res.results.map((r) => {
    // The display name falls back to the username, as on the account page, then to the start of the email.
    const out = { userId: r.id, displayName: r.name || r.displayUsername || r.username || String(r.email).split("@")[0], role: r.role, joinedAt: r.joined_at };
    if (me.role === "guildmaster") out.email = r.email;
    return out;
  });
}

export async function removeMember(db, user, guildId, targetId) {
  const m = await requireGuildmaster(db, guildId, user.id);
  if (m.personal_for) fail(400, "personal_guild", "A personal guild has no other members.");
  const target = await membership(db, guildId, targetId);
  if (!target) fail(404, "no_member", "That person is not in this guild.");
  if (target.role === "guildmaster") fail(400, "is_guildmaster", "Transfer the guild before removing its Guildmaster.");
  await db.prepare("DELETE FROM guild_member WHERE guild_id = ? AND user_id = ?").bind(guildId, targetId).run();
}

export async function leaveGuild(db, user, guildId) {
  const m = await requireMember(db, guildId, user.id);
  if (m.personal_for) fail(400, "personal_guild", "You cannot leave your personal guild.");
  if (m.role === "guildmaster") fail(400, "is_guildmaster", "Transfer the guild before leaving it.");
  await db.prepare("DELETE FROM guild_member WHERE guild_id = ? AND user_id = ?").bind(guildId, user.id).run();
}

// Deletes a shared guild for everyone; members and invites go with it. The caller wipes its Durable Object.
// Returns the members who should be told, so their connections can be closed.
export async function deleteGuild(db, user, guildId) {
  const m = await requireGuildmaster(db, guildId, user.id);
  if (m.personal_for) fail(400, "personal_guild", "A personal guild cannot be deleted.");
  const members = await db.prepare("SELECT user_id FROM guild_member WHERE guild_id = ?").bind(guildId).all();
  await db.batch([
    db.prepare("DELETE FROM guest_link WHERE guild_id = ?").bind(guildId),
    db.prepare("DELETE FROM guild_invite WHERE guild_id = ?").bind(guildId),
    db.prepare("DELETE FROM guild_member WHERE guild_id = ?").bind(guildId),
    db.prepare("DELETE FROM guild WHERE id = ?").bind(guildId)
  ]);
  return members.results.map((r) => r.user_id);
}

export async function transferGuild(db, user, guildId, targetId) {
  const m = await requireGuildmaster(db, guildId, user.id);
  if (m.personal_for) fail(400, "personal_guild", "A personal guild cannot be transferred.");
  const target = await membership(db, guildId, targetId);
  if (!target || targetId === user.id) fail(404, "no_member", "Pick another member of this guild.");
  await db.batch([
    db.prepare("UPDATE guild_member SET role = 'member' WHERE guild_id = ? AND user_id = ?").bind(guildId, user.id),
    db.prepare("UPDATE guild_member SET role = 'guildmaster' WHERE guild_id = ? AND user_id = ?").bind(guildId, targetId)
  ]);
}
