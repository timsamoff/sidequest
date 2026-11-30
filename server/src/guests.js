// Guest links: a read-only snapshot of one quest that anyone with the link can view until it's revoked or expires.
// Every function takes a D1 database first, so the same code runs in the Worker and in the node tests.
import { GuildError, memberInfo, planFor } from "./guilds.js";

export const MAX_GUEST_HTML = 1900000;
const MAX_EXPIRY = 5 * 365 * 86400000;

function fail(status, code, message) { throw new GuildError(status, code, message); }

function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function requireMember(db, guildId, userId) {
  const info = await memberInfo(db, guildId, userId);
  if (!info) fail(404, "no_guild", "That guild was not found.");
  return info;
}

// Anyone in the guild can share; a personal guild's quests are free to share, a shared guild's need the paid plan.
export async function createGuestLink(db, user, guildId, input, now) {
  const info = await requireMember(db, guildId, user.id);
  if (!info.personal && (await planFor(db, user.id, now)) !== "paid") fail(402, "paid_only", "Sharing a guild’s quests with guests comes with the paid plan.");
  const questId = String((input && input.questId) || ""), title = String((input && input.title) || "").trim().slice(0, 200);
  const html = input && typeof input.html === "string" ? input.html : "";
  if (!questId || questId.length > 64) fail(400, "bad_quest", "A quest is needed.");
  if (!html) fail(400, "bad_page", "The shared page is empty.");
  if (html.length > MAX_GUEST_HTML) fail(413, "too_big", "This quest is too large to share as a guest link. Try leaving out issues or the brandmark.");
  let expiresAt = input && input.expiresAt != null ? Number(input.expiresAt) : null;
  if (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + MAX_EXPIRY)) fail(400, "bad_expiry", "Choose an expiry date after today.");
  const token = newToken();
  await db.prepare("INSERT INTO guest_link (token, guild_id, quest_id, title, html, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(token, guildId, questId, title || "Shared quest", html, user.id, now, expiresAt).run();
  return { token, createdAt: now, expiresAt };
}

// A quest's links that still work, newest first, with who made each one.
export async function listGuestLinks(db, user, guildId, questId, now) {
  const info = await requireMember(db, guildId, user.id);
  const res = await db.prepare(
    "SELECT l.token, l.created_at, l.expires_at, l.created_by, COALESCE(NULLIF(u.name, ''), u.displayUsername, u.username) AS by_name "
    + "FROM guest_link l LEFT JOIN \"user\" u ON u.id = l.created_by "
    + "WHERE l.guild_id = ? AND l.quest_id = ? AND l.revoked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > ?) ORDER BY l.created_at DESC"
  ).bind(guildId, String(questId || ""), now).all();
  return res.results.map((r) => ({
    token: r.token, createdAt: r.created_at, expiresAt: r.expires_at, by: r.by_name || "",
    mine: r.created_by === user.id, canRevoke: r.created_by === user.id || info.role === "guildmaster"
  }));
}

// The person who made a link, or the Guildmaster, can revoke it, which erases the stored page.
export async function revokeGuestLink(db, user, guildId, token, now) {
  const info = await requireMember(db, guildId, user.id);
  const row = await db.prepare("SELECT created_by FROM guest_link WHERE token = ? AND guild_id = ?").bind(String(token || ""), guildId).first();
  if (!row) fail(404, "no_link", "That guest link was not found.");
  if (row.created_by !== user.id && info.role !== "guildmaster") fail(403, "not_allowed", "Only the person who made this link, or the Guildmaster, can revoke it.");
  await db.prepare("UPDATE guest_link SET revoked_at = ?, html = '', title = '' WHERE token = ?").bind(now, token).run();
}

// The page a guest sees, or why there isn't one.
export async function guestPage(db, token, now) {
  if (!token || typeof token !== "string" || token.length > 100) return { status: "missing" };
  const row = await db.prepare("SELECT html, expires_at, revoked_at FROM guest_link WHERE token = ?").bind(token).first();
  if (!row) return { status: "missing" };
  if (row.revoked_at) return { status: "revoked" };
  if (row.expires_at !== null && row.expires_at <= now) return { status: "expired" };
  return { status: "ok", html: row.html };
}
