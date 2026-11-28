// The guild switcher: the open guild's name, the strap that opens the guild list, and New guild.
// It draws from `account` (filled by session.js), so it shows nothing signed out or in the single-file build.
import { account, ALL_GUILDS, openGuild, guildChoices, multiGuild, PERSONAL_NAME } from "./guild-view.js";
import { $, el, on, setMsg } from "./dom.js";
import { openModal, closeModal } from "./dialogs.js";

export var GUILD_COLORS = [["brass", "Brass"], ["blue", "Blue"], ["red", "Red"], ["green", "Green"], ["plum", "Plum"], ["orange", "Orange"]];

export function guildColor(c) { return GUILD_COLORS.some(function (x) { return x[0] === c; }) ? "var(--guild-" + c + ")" : "var(--guild-none)"; }
function tagOf(g) { return g.personal ? "" : g.id; }
export function guildByTag(tag) { return (account.guilds || []).filter(function (g) { return tagOf(g) === tag; })[0] || null; }
export function guildLabel(tag) {
  if (tag === ALL_GUILDS) return "All guilds";
  var g = guildByTag(tag);
  return !g ? "" : g.personal ? PERSONAL_NAME : g.name;
}
// Pages that belong to the person, not a guild, so their titles carry no guild name.
var PERSONAL_VIEWS = ["jobs", "workshop", "help", "settings"];

// Updates the guild beside the page title and the straps; `tag` is the guild the page shows.
export function renderGuildChrome(view, tag) {
  var many = multiGuild(), name = many ? guildLabel(tag) : "", g = guildByTag(tag);
  var label = $("viewGuild");
  if (label) {
    label.hidden = !many || PERSONAL_VIEWS.indexOf(view) >= 0 || !name;
    label.textContent = "";
    if (!label.hidden) {
      var sw = el("span", { "class": "gswatch", "aria-hidden": "true" });
      sw.style.setProperty("--gcolor", tag === ALL_GUILDS ? "var(--muted)" : guildColor(g && g.color));
      label.appendChild(sw); label.appendChild(document.createTextNode(name));
      $("titleRow").appendChild(label);
    }
  }
  var unseen = many && account.guilds.some(function (x) { return x.unseen; });
  ["guildStrap", "mguildStrap"].forEach(function (id) {
    var b = $(id); if (!b) return;
    b.hidden = !many;
    b.setAttribute("aria-label", "Switch guild. Now in " + name + (unseen ? ". A guild has new changes." : "."));
    b.querySelector(".gdot").hidden = !unseen;
  });
  var side = document.querySelector(".side");
  if (side) side.classList.toggle("hasstrap", many);
  if (!many) closeLining();
}

var openedFrom = null;
function closeLining() {
  var l = $("guildLining");
  if (!l || l.hidden) return;
  l.classList.remove("open");
  if (openedFrom) { openedFrom.setAttribute("aria-expanded", "false"); }
  var from = openedFrom; openedFrom = null;
  window.setTimeout(function () { if (!l.classList.contains("open")) l.hidden = true; }, 300);
  return from;
}

function item(list, label, sub, tag, color, current, unseen) {
  var li = el("li"), b = el("button", { type: "button" });
  if (current) b.setAttribute("aria-current", "true");
  var sw = el("span", { "class": "gswatch", "aria-hidden": "true" }); sw.style.setProperty("--gcolor", color); b.appendChild(sw);
  var t = el("span", { "class": "gtext" }, label);
  if (sub) t.appendChild(el("span", { "class": "gsub" }, sub));
  b.appendChild(t);
  if (unseen) b.appendChild(el("span", { "class": "gunseen", title: "New changes" }));
  if (unseen) b.setAttribute("aria-label", label + (sub ? ", " + sub : "") + ", new changes");
  on(b, "click", function () { var from = closeLining(); account.switchGuild(tag); if (from) from.focus(); });
  li.appendChild(b); list.appendChild(li);
}

function fillList() {
  var list = $("guildList"); list.innerHTML = "";
  var open = openGuild(), guilds = account.guilds || [];
  item(list, "All guilds", "Every guild together", ALL_GUILDS, "var(--lining-ink)", open === ALL_GUILDS, false);
  var own = guilds.filter(function (g) { return g.role === "guildmaster"; }), joined = guilds.filter(function (g) { return g.role !== "guildmaster"; });
  own.forEach(function (g) { item(list, g.personal ? PERSONAL_NAME : g.name, g.personal ? "Only you" : "Guildmaster", tagOf(g), guildColor(g.color), open === tagOf(g), g.unseen); });
  if (joined.length) {
    list.appendChild(el("li", { "class": "glabel" }, "Joined"));
    joined.forEach(function (g) { item(list, g.name, g.guildmaster ? "Guildmaster: " + g.guildmaster : "Member", tagOf(g), guildColor(g.color), open === tagOf(g), g.unseen); });
  }
  var li = el("li"), nb = el("button", { type: "button", "class": "gnew" }, "+ New guild");
  on(nb, "click", function () { closeLining(); newGuildDialog(); });
  li.appendChild(nb); list.appendChild(li);
}

// The lining drops from under the leather the strap hangs from: the sidebar's brand row or the phone top bar.
function openLining(strap) {
  var l = $("guildLining"), host = strap.parentElement, r = host.getBoundingClientRect();
  // The sidebar is its own layer, so on wide screens the lining joins it to slide out from under the brand row.
  var layer = strap.closest(".side") || document.body;
  if (l.parentNode !== layer) layer.appendChild(l);
  fillList();
  l.style.top = (r.bottom - 22) + "px"; l.style.left = r.left + "px"; l.style.width = r.width + "px";
  l.hidden = false;
  strap.setAttribute("aria-expanded", "true"); openedFrom = strap;
  window.requestAnimationFrame(function () { l.classList.add("open"); var first = l.querySelector("button[aria-current]") || l.querySelector("button"); if (first) first.focus(); });
}

export function wireGuildSwitcher() {
  ["guildStrap", "mguildStrap"].forEach(function (id) {
    var b = $(id); if (!b) return;
    on(b, "click", function () { if (openedFrom === b) closeLining(); else { closeLining(); openLining(b); } });
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && openedFrom) { var from = closeLining(); if (from) from.focus(); } });
  document.addEventListener("pointerdown", function (e) {
    if (!openedFrom || !e.target.closest) return;
    if (!e.target.closest("#guildLining") && !e.target.closest(".gstrap")) closeLining();
  });
  window.addEventListener("resize", function () { closeLining(); });
}

// One button per guild; `except` leaves out the quest's own guild for Copy and Move. The open guild comes first.
export function pickGuild(title, intro, onPick, except) {
  var open = openGuild();
  var list = guildChoices().filter(function (c) { return c.tag !== except; });
  list.sort(function (a, b) { return (b.tag === open) - (a.tag === open); });
  openModal(title, function (body) {
    body.appendChild(el("p", { "class": "first" }, intro));
    var acts = el("div", { "class": "actions" });
    list.forEach(function (c) {
      var g = guildByTag(c.tag), b = el("button", { type: "button", "class": "small" + (c.tag === open ? " primary" : "") });
      var sw = el("span", { "class": "gswatch", "aria-hidden": "true" }); sw.style.setProperty("--gcolor", guildColor(g && g.color));
      b.appendChild(sw); b.appendChild(document.createTextNode(c.name));
      on(b, "click", function () { closeModal(); onPick(c.tag); });
      acts.appendChild(b);
    });
    acts.appendChild(on(el("button", { type: "button", "class": "small" }, "Cancel"), "click", closeModal));
    body.appendChild(acts);
  });
}

function colorField(value) {
  var wrap = el("div", { "class": "colorpick", role: "radiogroup", "aria-label": "Guild color" });
  GUILD_COLORS.forEach(function (c) {
    var lab = el("label"), r = el("input", { type: "radio", name: "guildcolor", value: c[0] });
    if (c[0] === value) r.checked = true;
    var sw = el("span", { "class": "gswatch", "aria-hidden": "true" }); sw.style.setProperty("--gcolor", guildColor(c[0]));
    lab.appendChild(r); lab.appendChild(sw); lab.appendChild(el("span", null, c[1]));
    wrap.appendChild(lab);
  });
  return wrap;
}

// More guilds come with the paid plan; a free account is pointed to it instead of the form.
export function newGuildDialog() {
  if (account.plan !== "paid") {
    openModal("New guild", function (body) {
      body.appendChild(el("p", { "class": "first" }, "More guilds come with the paid plan, along with inviting other Adventurers into them. Your own guild and one guild you’re invited to are free."));
      var acts = el("div", { "class": "actions" });
      acts.appendChild(on(el("button", { type: "button", "class": "small" }, "Close"), "click", closeModal));
      acts.appendChild(el("a", { "class": "btnlink small primary", href: "account.html" }, "See the paid plan"));
      body.appendChild(acts);
    });
    return;
  }
  openModal("New guild", function (body) {
    body.appendChild(el("p", { "class": "hint first" }, "A guild holds its own quests. You can invite other Adventurers into it once it’s made."));
    var f = el("div", { "class": "field" }), name = el("input", { type: "text", id: "f-guildname", autocomplete: "off", maxlength: "60" });
    f.appendChild(el("label", { "for": "f-guildname" }, "Guild name")); f.appendChild(name); body.appendChild(f);
    var nameMsg = el("p", { "class": "msg", role: "alert" }); body.appendChild(nameMsg);
    var c = el("div", { "class": "field" });
    c.appendChild(el("span", { "class": "label", id: "guildColorLabel" }, "Color")); c.appendChild(colorField(GUILD_COLORS[0][0]));
    body.appendChild(c);
    var msg = el("p", { "class": "msg", role: "status" }); body.appendChild(msg);
    var acts = el("div", { "class": "actions" });
    var make = el("button", { type: "button", "class": "small primary" }, "Make guild");
    on(make, "click", function () {
      var v = name.value.trim();
      if (!v) { setMsg(nameMsg, "Enter a name for the guild.", "error"); name.focus(); return; }
      var checked = body.querySelector("input[name=guildcolor]:checked");
      make.disabled = true; setMsg(msg, "Making the guild…", "");
      account.createGuild(v, checked ? checked.value : GUILD_COLORS[0][0]).then(function (err) {
        if (!err) { closeModal(); return; }
        make.disabled = false; setMsg(msg, err, "error");
      });
    });
    acts.appendChild(make);
    acts.appendChild(on(el("button", { type: "button", "class": "small" }, "Cancel"), "click", closeModal));
    body.appendChild(acts);
  });
}
