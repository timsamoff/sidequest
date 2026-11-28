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
// Whether this person leads guild `tag`: always signed out and in the personal guild; in a shared guild, its Guildmaster.
export function leadsGuild(tag) {
  if (!view.on || !tag) return true;
  var g = (account.guilds || []).filter(function (x) { return !x.personal && x.id === tag; })[0];
  return !!g && g.role === "guildmaster";
}
export function guildmasterOf(tag) { var g = (account.guilds || []).filter(function (x) { return !x.personal && x.id === tag; })[0]; return g ? g.guildmaster || "" : ""; }
// The guilds a quest can go to, as { tag, name } with "" for the personal guild.
export var PERSONAL_NAME = "Personal Sidequest";
export function guildChoices() { return (account.guilds || []).map(function (g) { return { tag: g.personal ? "" : g.id, name: g.personal ? PERSONAL_NAME : g.name }; }); }
export function multiGuild() { return guildChoices().length > 1; }
export function guildNameOf(tag) { var c = guildChoices().filter(function (x) { return x.tag === tag; })[0]; return c ? c.name : ""; }
// Where a new quest goes until the guild picker asks: the open guild, or the personal guild from All guilds.
export function newGuild() { return viewGuild(); }
