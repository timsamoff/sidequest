// Deleting an account. Each guild the person leads with other members needs a decision (transfer to a member,
// or delete) before anything is removed; their other guilds, personal guild, sign-in, and sessions then go.
import { GuildError, listGuilds, listMembers, deleteGuild, transferGuild, leaveGuild } from "./guilds.js";

function fail(status, code, message, extra) {
  const e = new GuildError(status, code, message);
  if (extra) e.extra = extra;
  throw e;
}

// What has to be decided: the shared guilds this person leads, with their other members.
export async function deletionPlan(db, user) {
  const guilds = await listGuilds(db, user.id);
  const led = [];
  for (const g of guilds) {
    if (g.personal || g.role !== "guildmaster") continue;
    const others = (await listMembers(db, user, g.id)).filter((m) => m.userId !== user.id);
    led.push({ id: g.id, name: g.name, members: others.map((m) => ({ userId: m.userId, displayName: m.displayName })) });
  }
  return { guilds: guilds, led: led };
}

// `decisions` maps a guild id to "delete" or { transfer: userId }. Returns the guild ids whose stored data the
// caller must erase and the guilds whose connections must be closed for this person.
export async function deleteAccount(db, user, decisions) {
  const plan = await deletionPlan(db, user);
  const choose = decisions || {};
  const missing = plan.led.filter((g) => g.members.length && !(choose[g.id] === "delete" || (choose[g.id] && plan.led.find((x) => x.id === g.id).members.some((m) => m.userId === choose[g.id].transfer))));
  if (missing.length) fail(400, "decide", "Choose what happens to each guild you lead first.", { guilds: missing.map((g) => g.id) });
  const erase = [], kick = [];
  for (const g of plan.led) {
    const d = choose[g.id];
    if (g.members.length && d !== "delete") {
      await transferGuild(db, user, g.id, d.transfer);
      await leaveGuild(db, user, g.id);
      kick.push(g.id);
    } else {
      await deleteGuild(db, user, g.id);
      erase.push(g.id);
    }
  }
  for (const g of plan.guilds) {
    if (g.personal) { erase.push(g.id); continue; }
    if (g.role !== "guildmaster") { await leaveGuild(db, user, g.id); kick.push(g.id); }
  }
  const id = user.id;
  // Rows that point at the account without going with it are cleared first; purchases stay, unlinked, for records.
  await db.batch([
    db.prepare("UPDATE guild_invite SET used_by = NULL WHERE used_by = ?").bind(id),
    db.prepare("DELETE FROM guild_invite WHERE created_by = ?").bind(id),
    db.prepare("DELETE FROM guest_link WHERE created_by = ?").bind(id),
    db.prepare("DELETE FROM guild_member WHERE user_id = ?").bind(id),
    db.prepare("DELETE FROM guild WHERE personal_for = ?").bind(id),
    // A guild this person made but no longer leads now names its current Guildmaster as its maker.
    db.prepare("UPDATE guild SET created_by = (SELECT gm.user_id FROM guild_member gm WHERE gm.guild_id = guild.id AND gm.role = 'guildmaster' LIMIT 1) WHERE created_by = ? AND personal_for IS NULL").bind(id),
    db.prepare("DELETE FROM user_history WHERE user_id = ? OR changed_by = ?").bind(id, id),
    db.prepare("DELETE FROM entitlement WHERE user_id = ?").bind(id),
    db.prepare("UPDATE purchase SET user_id = NULL WHERE user_id = ?").bind(id),
    db.prepare('DELETE FROM "session" WHERE userId = ?').bind(id),
    db.prepare('DELETE FROM "account" WHERE userId = ?').bind(id),
    db.prepare('DELETE FROM "user" WHERE id = ?').bind(id)
  ]);
  return { erase: erase, kick: kick };
}
