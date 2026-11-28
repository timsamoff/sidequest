// The guild switcher: the open guild's name, the strap that opens the guild list, and managing guilds.
// It draws from `account` (filled by session.js), so it shows nothing signed out or in the single-file build.
import { account, ALL_GUILDS, openGuild, guildChoices, multiGuild, PERSONAL_NAME } from "./guild-view.js";
import { $, el, on, setMsg, notify } from "./dom.js";
import { openModal, closeModal, confirmDialog } from "./dialogs.js";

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
  var li = el("li"), nb = el("button", { type: "button", "class": "gnew" }, "+ Add guild");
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

// The name and color form, shared by Add guild and Edit. `submit` resolves null when done or an error message.
function guildForm(title, intro, initial, submitLabel, submit) {
  openModal(title, function (body) {
    if (intro) body.appendChild(el("p", { "class": "hint first" }, intro));
    var f = el("div", { "class": "field" }), name = el("input", { type: "text", id: "f-guildname", autocomplete: "off", maxlength: "60" });
    name.value = initial.name || "";
    f.appendChild(el("label", { "for": "f-guildname" }, "Guild name")); f.appendChild(name); body.appendChild(f);
    var nameMsg = el("p", { "class": "msg", role: "alert" }); body.appendChild(nameMsg);
    var c = el("div", { "class": "field" });
    c.appendChild(el("span", { "class": "label" }, "Color")); c.appendChild(colorField(initial.color || GUILD_COLORS[0][0]));
    body.appendChild(c);
    var msg = el("p", { "class": "msg", role: "status" }); body.appendChild(msg);
    var acts = el("div", { "class": "actions" });
    var go = el("button", { type: "button", "class": "small primary" }, submitLabel);
    on(go, "click", function () {
      var v = name.value.trim();
      if (!v) { setMsg(nameMsg, "Enter a name for the guild.", "error"); name.focus(); return; }
      var checked = body.querySelector("input[name=guildcolor]:checked");
      go.disabled = true; setMsg(msg, "Saving…", "");
      submit(v, checked ? checked.value : GUILD_COLORS[0][0]).then(function (err) {
        if (!err) { closeModal(); return; }
        go.disabled = false; setMsg(msg, err, "error");
      });
    });
    acts.appendChild(go);
    acts.appendChild(on(el("button", { type: "button", "class": "small" }, "Cancel"), "click", closeModal));
    body.appendChild(acts);
  });
}

// More guilds come with the paid plan; a free account is pointed to it instead of the form.
export function newGuildDialog() {
  if (account.plan !== "paid") {
    openModal("Add guild", function (body) {
      body.appendChild(el("p", { "class": "first" }, "More guilds come with the paid plan, along with inviting other Adventurers into them. Your Personal Sidequest and one guild you’re invited to are free."));
      var acts = el("div", { "class": "actions" });
      acts.appendChild(on(el("button", { type: "button", "class": "small" }, "Close"), "click", closeModal));
      acts.appendChild(el("a", { "class": "btnlink small primary", href: "account.html" }, "See the paid plan"));
      body.appendChild(acts);
    });
    return;
  }
  guildForm("Add guild", "A guild holds its own quests. You can invite other Adventurers into it once it’s made.", {}, "Add guild", account.createGuild);
}

var OFFLINE = "Sidequest couldn’t reach the server. Try again when you’re online.";
function report(err, done) { if (err) notify(err, null, "problem"); else if (done) notify(done); }

function transferDialog(g) {
  account.guildMembers(g.id).then(function (members) {
    if (!members) { notify(OFFLINE, null, "problem"); return; }
    var others = members.filter(function (m) { return m.role !== "guildmaster"; });
    if (!others.length) { notify("Invite someone into " + g.name + " first. A guild can only go to one of its members.", null, "problem"); return; }
    openModal("Transfer " + g.name, function (body) {
      body.appendChild(el("p", { "class": "first" }, "Choose the member who becomes Guildmaster. You stay in " + g.name + " as a member."));
      var acts = el("div", { "class": "actions" });
      others.forEach(function (m) {
        acts.appendChild(on(el("button", { type: "button", "class": "small" }, m.displayName), "click", function () {
          closeModal();
          confirmDialog("Make " + m.displayName + " Guildmaster?", m.displayName + " will lead " + g.name + ", and only they can give it back.", "Transfer guild", function () {
            account.transferGuild(g.id, m.userId).then(function (err) { report(err, m.displayName + " is now Guildmaster of " + g.name + "."); });
          });
        }));
      });
      acts.appendChild(on(el("button", { type: "button", "class": "small" }, "Cancel"), "click", closeModal));
      body.appendChild(acts);
    });
  });
}

// The warning names how many other members lose the guild along with you.
function deleteDialog(g) {
  account.guildMembers(g.id).then(function (members) {
    if (!members) { notify(OFFLINE, null, "problem"); return; }
    var n = members.filter(function (m) { return m.role !== "guildmaster"; }).length;
    var text = n
      ? g.name + " has " + n + (n === 1 ? " other member" : " other members") + ". Deleting it removes " + g.name + " and all its quests for " + (n === 1 ? "them" : "all of them") + " too. This can’t be undone."
      : g.name + " and all its quests are deleted. This can’t be undone.";
    confirmDialog("Delete " + g.name + "?", text, "Delete guild", function () {
      account.deleteGuild(g.id).then(function (err) { report(err, g.name + " was deleted."); });
    });
  });
}

// The Guilds list in Options' Account box, shown with more than one guild, and the Add guild button.
export function guildManager(box) {
  if (!account.guilds) return;
  if (multiGuild()) {
    box.appendChild(el("h3", { "class": "guildshead" }, "Guilds"));
    var ul = el("ul", { "class": "guildrows" });
    account.guilds.forEach(function (g) {
      var li = el("li"), info = el("div", { "class": "guildinfo" });
      var sw = el("span", { "class": "gdotsmall", "aria-hidden": "true" }); sw.style.setProperty("--gcolor", guildColor(g.color));
      info.appendChild(sw);
      var txt = el("span", null, g.personal ? PERSONAL_NAME : g.name);
      txt.appendChild(el("span", { "class": "hint guildrole" }, g.personal ? "Only you" : g.role === "guildmaster" ? "Guildmaster" : g.guildmaster ? "Guildmaster: " + g.guildmaster : "Member"));
      info.appendChild(txt); li.appendChild(info);
      var acts = el("div", { "class": "actions" });
      if (!g.personal && g.role === "guildmaster") {
        acts.appendChild(on(el("button", { type: "button", "class": "small" }, "Edit"), "click", function () {
          guildForm("Edit " + g.name, null, g, "Save", function (name, color) { return account.editGuild(g.id, name, color); });
        }));
        acts.appendChild(on(el("button", { type: "button", "class": "small" }, "Transfer"), "click", function () { transferDialog(g); }));
        acts.appendChild(on(el("button", { type: "button", "class": "small danger" }, "Delete"), "click", function () { deleteDialog(g); }));
      } else if (!g.personal) {
        acts.appendChild(on(el("button", { type: "button", "class": "small danger" }, "Leave"), "click", function () {
          confirmDialog("Leave " + g.name + "?", "Its quests leave your devices. The Guildmaster can invite you back.", "Leave guild", function () {
            account.leaveGuild(g.id).then(function (err) { report(err, "You left " + g.name + "."); });
          });
        }));
      }
      li.appendChild(acts); ul.appendChild(li);
    });
    box.appendChild(ul);
  }
  var add = el("div", { "class": "actions" });
  add.appendChild(on(el("button", { type: "button", "class": "small" }, "+ Add guild"), "click", newGuildDialog));
  box.appendChild(add);
}
