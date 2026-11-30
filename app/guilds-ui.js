// The guild switcher: the open guild's name, the strap that opens the guild list, and managing guilds.
// It draws from `account` (filled by session.js), so it shows nothing signed out or in the single-file build.
import { account, ALL_GUILDS, openGuild, guildChoices, multiGuild, PERSONAL_NAME } from "./guild-view.js";
import { $, el, on, setMsg, notify } from "./dom.js";
import { openModal, closeModal, confirmDialog } from "./dialogs.js";
import { fmtY } from "./dates.js";
import { changed } from "./state.js";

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
      var sel = $("questStatusSel");
      if (sel && sel.parentNode === $("titleRow")) $("titleRow").insertBefore(label, sel); else $("titleRow").appendChild(label);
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
  var li = el("li"), b = el("button", { type: "button", title: tag === ALL_GUILDS ? "View quests from all guilds" : "View " + label });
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
  item(list, "All guilds", "View quests from all guilds", ALL_GUILDS, "var(--lining-ink)", open === ALL_GUILDS, false);
  var own = guilds.filter(function (g) { return g.role === "guildmaster"; }), joined = guilds.filter(function (g) { return g.role !== "guildmaster"; });
  own.forEach(function (g) { item(list, g.personal ? PERSONAL_NAME : g.name, g.personal ? "Only you" : "Guildmaster", tagOf(g), guildColor(g.color), open === tagOf(g), g.unseen); });
  if (joined.length) {
    list.appendChild(el("li", { "class": "glabel" }, "Joined"));
    joined.forEach(function (g) { item(list, g.name, g.guildmaster ? "Guildmaster: " + g.guildmaster : "Member", tagOf(g), guildColor(g.color), open === tagOf(g), g.unseen); });
  }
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
      var g = guildByTag(c.tag), b = el("button", { type: "button", "class": "small" + (c.tag === open ? " primary" : ""), title: "Choose " + c.name });
      var sw = el("span", { "class": "gswatch", "aria-hidden": "true" }); sw.style.setProperty("--gcolor", guildColor(g && g.color));
      b.appendChild(sw); b.appendChild(document.createTextNode(c.name));
      on(b, "click", function () { closeModal(); onPick(c.tag); });
      acts.appendChild(b);
    });
    acts.appendChild(on(el("button", { type: "button", "class": "small", title: "Cancel" }, "Cancel"), "click", closeModal));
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
    // Like formDialog: a name error appears under the name only when there is one, then one message line.
    var nameMsg = null;
    var c = el("div", { "class": "field" });
    c.appendChild(el("span", { "class": "label" }, "Color")); c.appendChild(colorField(initial.color || GUILD_COLORS[0][0]));
    body.appendChild(c);
    var msg = el("p", { "class": "msg", role: "alert" }); body.appendChild(msg);
    var acts = el("div", { "class": "actions", style: "margin-top:6px" });
    var go = el("button", { type: "button", "class": "small primary", title: submitLabel }, submitLabel);
    on(go, "click", function () {
      var v = name.value.trim();
      if (!v) {
        if (!nameMsg) { nameMsg = el("p", { "class": "msg", role: "alert" }); f.parentNode.insertBefore(nameMsg, f.nextSibling); }
        setMsg(nameMsg, "Enter a name for the guild.", "error"); name.focus(); return;
      }
      var checked = body.querySelector("input[name=guildcolor]:checked");
      go.disabled = true; setMsg(msg, "", "");
      submit(v, checked ? checked.value : GUILD_COLORS[0][0]).then(function (err) {
        if (!err) { closeModal(); return; }
        go.disabled = false; setMsg(msg, err, "error");
      });
    });
    acts.appendChild(go);
    acts.appendChild(on(el("button", { type: "button", "class": "small", title: "Cancel" }, "Cancel"), "click", closeModal));
    body.appendChild(acts);
  });
}

// More guilds come with the paid plan; a free account is pointed to it instead of the form.
export function newGuildDialog() {
  if (account.plan !== "paid") {
    openModal("Add guild", function (body) {
      body.appendChild(el("p", { "class": "first" }, "The paid plan lets you create guilds, invite other adventurers, and sync your Personal Sidequest. On the free plan, your Personal Sidequest stays on this device, and you can join one guild by invite."));
      var acts = el("div", { "class": "actions" });
      acts.appendChild(on(el("button", { type: "button", "class": "small", title: "Close" }, "Close"), "click", closeModal));
      acts.appendChild(el("a", { "class": "btnlink small primary", href: "account.html", title: "See the paid plan on your account page" }, "See the paid plan"));
      body.appendChild(acts);
    });
    return;
  }
  guildForm("Add guild", "A guild holds its own quests. You can invite other adventurers into it once it’s made.", {}, "Add guild", account.createGuild);
}

var OFFLINE = "Sidequest couldn’t reach the server. Try again when you’re online.";
function report(err, done) { if (err) notify(err, null, "problem"); else if (done) notify(done); }

function transferDialog(g) {
  account.guildMembers(g.id).then(function (members) {
    if (!members) { notify(OFFLINE, null, "problem"); return; }
    var others = members.filter(function (m) { return m.role !== "guildmaster"; });
    if (!others.length) { notify("Invite someone into " + g.name + " first. A guild can only be transferred to one of its members.", null, "problem"); return; }
    openModal("Transfer " + g.name, function (body) {
      body.appendChild(el("p", { "class": "first" }, "Choose a member to become Guildmaster. You’ll remain in " + g.name + " as a member."));
      var f = el("div", { "class": "field" }), sel = el("select", { id: "f-guildmaster", "class": "plain" }), msg = null;
      sel.appendChild(el("option", { value: "" }, "Choose a member"));
      others.forEach(function (m) { sel.appendChild(el("option", { value: m.userId }, m.displayName)); });
      f.appendChild(el("label", { "for": "f-guildmaster" }, "New Guildmaster")); f.appendChild(sel); body.appendChild(f);
      var acts = el("div", { "class": "actions" });
      acts.appendChild(on(el("button", { type: "button", "class": "small primary", title: "Make the chosen member the Guildmaster" }, "Transfer guild"), "click", function () {
        var m = others.filter(function (x) { return x.userId === sel.value; })[0];
        if (!m) {
          if (!msg) { msg = el("p", { "class": "msg", role: "alert" }); f.appendChild(msg); }
          setMsg(msg, "Choose a member.", "error"); sel.focus(); return;
        }
        closeModal();
        confirmDialog("Make " + m.displayName + " Guildmaster?", m.displayName + " will become Guildmaster of " + g.name + ". Only they can transfer the role back to you.", "Transfer guild", function () {
          account.transferGuild(g.id, m.userId).then(function (err) { report(err, m.displayName + " is now Guildmaster of " + g.name + "."); });
        });
      }));
      acts.appendChild(on(el("button", { type: "button", "class": "small", title: "Cancel" }, "Cancel"), "click", closeModal));
      body.appendChild(acts);
    });
  });
}

// Picks guild members to assign to a task or issue; those already assigned aren't offered.
export function assignDialog(t, tag) {
  account.guildMembers(tag).then(function (members) {
    if (!members) { notify(OFFLINE, null, "problem"); return; }
    var open = members.filter(function (m) { return !t.assignees.some(function (a) { return a.id === m.userId; }); });
    if (!open.length) { notify("Everyone in this guild is already assigned."); return; }
    openModal("Assign", function (body) {
      body.appendChild(el("p", { "class": "first" }, "Who should work on \u201c" + t.what + "\u201d?"));
      var acts = el("div", { "class": "actions" });
      open.forEach(function (m) {
        acts.appendChild(on(el("button", { type: "button", "class": "small", title: "Assign " + m.displayName }, m.displayName), "click", function () {
          t.assignees.push({ id: m.userId, name: m.displayName.slice(0, 120) });
          closeModal(); changed(); notify("Assigned " + m.displayName + ".");
        }));
      });
      acts.appendChild(on(el("button", { type: "button", "class": "small", title: "Cancel" }, "Cancel"), "click", closeModal));
      body.appendChild(acts);
    });
  });
}

// Members of a guild; its Guildmaster can also remove members and make, copy, and revoke invite links.
export function membersDialog(g) {
  var lead = g.role === "guildmaster", made = null;
  openModal(g.name + " members", function (body) {
    function render() {
      body.innerHTML = "";
      var list = el("ul", { "class": "guildrows" }), invites = el("ul", { "class": "guildrows" });
      body.appendChild(list);
      list.appendChild(el("li", { "class": "hint" }, "Loading\u2026"));
      account.guildMembers(g.id).then(function (members) {
        list.innerHTML = "";
        if (!members) { list.appendChild(el("li", { "class": "hint" }, OFFLINE)); return; }
        members.forEach(function (m) {
          var li = el("li"), info = el("span", null, m.displayName);
          info.appendChild(el("span", { "class": "hint guildrole" }, m.role === "guildmaster" ? "Guildmaster" : (m.email || "Member")));
          li.appendChild(info);
          if (lead && m.role !== "guildmaster") li.appendChild(on(el("button", { type: "button", "class": "small danger", title: "Remove " + m.displayName + " from this guild" }, "Remove"), "click", function () {
            confirmDialog("Remove " + m.displayName + "?", m.displayName + " loses " + g.name + " and its quests on all their devices. You can invite them again.", "Remove", function () {
              account.removeMember(g.id, m.userId).then(function (err) { report(err, m.displayName + " was removed from " + g.name + "."); if (!err) membersDialog(g); });
            });
          }));
          list.appendChild(li);
        });
      });
      if (!lead) return;
      body.appendChild(el("h3", { "class": "guildshead" }, "Invite adventurers"));
      body.appendChild(el("p", { "class": "hint" }, "Anyone with this link can join " + g.name + " until it expires."));
      var row = el("div", { "class": "actions" });
      var days = el("select", { "class": "plain", "aria-label": "Link lasts", style: "width:auto" });
      [[1, "1 day"], [7, "7 days"], [14, "14 days"], [30, "30 days"]].forEach(function (d) { var o = el("option", { value: String(d[0]) }, "Lasts " + d[1]); if (d[0] === 7) o.selected = true; days.appendChild(o); });
      var oneLab = el("label", { "class": "radiorow" }), one = el("input", { type: "checkbox" });
      oneLab.appendChild(one); oneLab.appendChild(el("span", null, "One use only"));
      var make = el("button", { type: "button", "class": "small primary", title: "Make a link that invites people to this guild" }, "Make invite link");
      var msg = el("p", { "class": "msg", role: "alert" });
      on(make, "click", function () {
        make.disabled = true;
        account.createInvite(g.id, Number(days.value), one.checked).then(function (r) {
          make.disabled = false;
          if (r.error) { setMsg(msg, r.error, "error"); return; }
          made = r.link; render();
        });
      });
      row.appendChild(days); row.appendChild(oneLab); row.appendChild(make);
      body.appendChild(row); body.appendChild(msg);
      if (made) {
        var linkRow = el("div", { "class": "field" }), input = el("input", { type: "text", readonly: "readonly", value: made, "aria-label": "Invite link" });
        input.value = made;
        // The copy confirmation sits right under the link, in the success color.
        var copied = el("p", { "class": "msg okmsg", role: "status" });
        linkRow.appendChild(input); linkRow.appendChild(copied);
        var la = el("div", { "class": "actions" });
        la.appendChild(on(el("button", { type: "button", "class": "small", title: "Copy this link" }, "Copy link"), "click", function () {
          var done = function () { copied.textContent = "Copied. Send it to anyone that you\u2019d like to join."; };
          if (window.navigator.clipboard) window.navigator.clipboard.writeText(made).then(done, function () { input.select(); });
          else { input.select(); }
        }));
        if (window.navigator.share) la.appendChild(on(el("button", { type: "button", "class": "small", title: "Share this link" }, "Share"), "click", function () {
          window.navigator.share({ title: "Join " + g.name + " on Sidequest", url: made }).catch(function () { /* closed */ });
        }));
        linkRow.appendChild(la);
        body.appendChild(linkRow);
        body.appendChild(el("p", { "class": "hint" }, "This link is only shown once. Create a new one if you lose it."));
      }
      body.appendChild(el("h3", { "class": "guildshead" }, "Open invites"));
      body.appendChild(invites);
      account.guildInvites(g.id).then(function (list2) {
        if (!list2) { invites.appendChild(el("li", { "class": "hint" }, OFFLINE)); return; }
        if (!list2.length) { invites.appendChild(el("li", { "class": "hint" }, "No open invites.")); return; }
        list2.forEach(function (inv) {
          var li = el("li");
          li.appendChild(el("span", null, "Expires " + fmtY(inv.expiresAt) + (inv.singleUse ? " \u00b7 One use" : "")));
          li.appendChild(on(el("button", { type: "button", "class": "small danger", title: "Stop this invite link from working" }, "Revoke"), "click", function () {
            account.revokeInvite(g.id, inv.id).then(function (err) { report(err, "Invite revoked."); if (!err) render(); });
          }));
          invites.appendChild(li);
        });
      });
    }
    render();
  });
}

// The warning names how many other members lose the guild along with you.
function deleteDialog(g) {
  account.guildMembers(g.id).then(function (members) {
    if (!members) { notify(OFFLINE, null, "problem"); return; }
    var n = members.filter(function (m) { return m.role !== "guildmaster"; }).length;
    var text = n
      ? g.name + " has " + n + (n === 1 ? " other member" : " other members") + ". " + g.name + " and all its quests will be deleted permanently for everyone. This can’t be undone."
      : g.name + " and all its quests will be deleted permanently. This can’t be undone.";
    confirmDialog("Delete " + g.name + "?", text, "Delete guild", function () {
      account.deleteGuild(g.id).then(function (err) { report(err, g.name + " was deleted."); });
    });
  });
}

// Export my data and Delete account, at the end of Options' Account box, in the Add guild row if drawn.
export function accountActions(box, row) {
  if (!account.exportData) return;
  var acts = row || box.appendChild(el("div", { "class": "actions" }));
  acts.appendChild(on(el("button", { type: "button", "class": "small", title: "Save a copy of your data to a file" }, "Export my data"), "click", function () { account.exportData().then(function (err) { if (err) notify(err, null, "problem"); }); }));
  acts.appendChild(on(el("button", { type: "button", "class": "small danger", title: "Delete your account permanently" }, "Delete account"), "click", deleteAccountDialog));
}

// Nothing is deleted until each guild this person leads with others has a decision and the username is typed.
function deleteAccountDialog() {
  account.deletionPlan().then(function (plan) {
    if (!plan) { notify(OFFLINE, null, "problem"); return; }
    var shared = plan.led.filter(function (g) { return g.members.length; }), solo = plan.led.filter(function (g) { return !g.members.length; });
    var joined = plan.guilds.filter(function (g) { return !g.personal && g.role !== "guildmaster"; });
    openModal("Delete your account?", function (body) {
      body.appendChild(el("p", { "class": "first" }, "Deleting your account removes your sign-in, your place in every guild, and your Personal Sidequest from the server. This can\u2019t be undone. Export your data first if you want to keep a copy."));
      var picks = {};
      shared.forEach(function (g) {
        var f = el("div", { "class": "field" }), id = "del-" + g.id;
        f.appendChild(el("label", { "for": id }, g.name + " (" + g.members.length + (g.members.length === 1 ? " other member)" : " other members)")));
        var sel = el("select", { id: id, "class": "plain" });
        sel.appendChild(el("option", { value: "" }, "Choose what happens to " + g.name));
        g.members.forEach(function (m) { sel.appendChild(el("option", { value: "t:" + m.userId }, "Transfer it to " + m.displayName)); });
        sel.appendChild(el("option", { value: "delete" }, "Delete it for everyone"));
        f.appendChild(sel); body.appendChild(f); picks[g.id] = sel;
      });
      if (solo.length) body.appendChild(el("p", null, "These guilds have no other members and will be deleted: " + solo.map(function (g) { return g.name; }).join(", ") + "."));
      if (joined.length) body.appendChild(el("p", null, "You\u2019ll leave: " + joined.map(function (g) { return g.name; }).join(", ") + "."));
      var keepRow = el("label", { "class": "radiorow" }), keep = el("input", { type: "checkbox" }); keep.checked = true;
      keepRow.appendChild(keep); keepRow.appendChild(el("span", null, "Keep a copy of my Personal Sidequest on this device"));
      body.appendChild(el("div", { "class": "field" })).appendChild(keepRow);
      var who = (account.user && (account.user.username || account.user.email)) || "";
      var cf = el("div", { "class": "field" }), conf = el("input", { type: "text", id: "del-confirm", autocomplete: "off" });
      cf.appendChild(el("label", { "for": "del-confirm" }, "Type your username (" + who + ") to confirm")); cf.appendChild(conf); body.appendChild(cf);
      var msg = el("p", { "class": "msg", role: "alert" }); body.appendChild(msg);
      var acts = el("div", { "class": "actions", style: "margin-top:6px" });
      acts.appendChild(on(el("button", { type: "button", "class": "small", title: "Cancel" }, "Cancel"), "click", closeModal));
      var go = el("button", { type: "button", "class": "small dangerfill", title: "Delete your account permanently" }, "Delete account");
      on(go, "click", function () {
        var decisions = {}, missing = null;
        shared.forEach(function (g) {
          var v = picks[g.id].value;
          if (!v) { if (!missing) missing = g; return; }
          decisions[g.id] = v === "delete" ? "delete" : { transfer: v.slice(2) };
        });
        if (missing) { setMsg(msg, "Choose what happens to " + missing.name + ".", "error"); picks[missing.id].focus(); return; }
        if (conf.value.trim().toLowerCase() !== who.toLowerCase()) { setMsg(msg, "Type your username to confirm.", "error"); conf.focus(); return; }
        go.disabled = true; setMsg(msg, "", "");
        account.deleteAccount(decisions, conf.value.trim(), keep.checked).then(function (err) {
          if (err) { go.disabled = false; setMsg(msg, err, "error"); }
        });
      });
      acts.appendChild(go); body.appendChild(acts);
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
      if (!g.personal) acts.appendChild(on(el("button", { type: "button", "class": "small", title: "View the members of this guild" }, "Members"), "click", function () { membersDialog(g); }));
      if (!g.personal && g.role === "guildmaster") {
        acts.appendChild(on(el("button", { type: "button", "class": "small", title: "Change this guild’s name or color" }, "Edit"), "click", function () {
          guildForm("Edit " + g.name, null, g, "Save", function (name, color) { return account.editGuild(g.id, name, color); });
        }));
        acts.appendChild(on(el("button", { type: "button", "class": "small", title: "Make another member the Guildmaster" }, "Transfer"), "click", function () { transferDialog(g); }));
        acts.appendChild(on(el("button", { type: "button", "class": "small danger", title: "Delete this guild for everyone" }, "Delete"), "click", function () { deleteDialog(g); }));
      } else if (!g.personal) {
        acts.appendChild(on(el("button", { type: "button", "class": "small danger", title: "Leave this guild" }, "Leave"), "click", function () {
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
  add.appendChild(on(el("button", { type: "button", "class": "small", title: "Make a new guild" }, "+ Add guild"), "click", newGuildDialog));
  box.appendChild(add);
  return add;
}
