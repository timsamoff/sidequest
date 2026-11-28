// Which guild the views show when signed in; signed out, every check here passes. Personal records carry
// no guild tag ("" below), so data made signed out needs no change at sign-in.

export var ALL_GUILDS = "*";
var view = { on: false, open: ALL_GUILDS };

export function guildsOn() { return view.on; }
// `open` is "" for the personal guild, a guild id, or ALL_GUILDS.
export function setGuildView(open) { view = { on: true, open: open == null ? "" : open }; }
export function clearGuildView() { view = { on: false, open: ALL_GUILDS }; }
export function openGuild() { return view.on ? view.open : ALL_GUILDS; }
// The guild whose settings and history a view uses: All guilds uses the personal guild's.
export function viewGuild() { return view.on && view.open !== ALL_GUILDS ? view.open : ""; }
export function allGuildsOpen() { return view.on && view.open === ALL_GUILDS; }
export function guildOf(rec) { return rec && typeof rec.guild === "string" ? rec.guild : ""; }
export function showsGuild(g) { return !view.on || view.open === ALL_GUILDS || view.open === (g || ""); }
export function showsQuest(q) { return showsGuild(guildOf(q)); }
// What session.js tells the bundled app about the account; it stays empty in the single-file build.
// `status` is "", "local" (signed out on a server copy), or a sync state from createGuildSync().
export var account = { user: null, status: "", signInUrl: "", signOut: null };
export function setAccount(a) { Object.keys(a).forEach(function (k) { account[k] = a[k]; }); }
// Where a new quest goes until the guild picker asks: the open guild, or the personal guild from All guilds.
export function newGuild() { return viewGuild(); }
