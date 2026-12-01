import { aiButtons } from "./ai-import.js";
import { go, openTask, renderView } from "./app.js";
import { drawChart, drawQuestChart, rangeBlock } from "./chart.js";
import { DAY, TODAY, fmt, fmtY, iso, parseISO } from "./dates.js";
import { ideaDialog, questDialog } from "./dialogs.js";
import { $, el, helpLink, isHosted, isNarrow, notify, on, scrollTop, setFocusKey, uid } from "./dom.js";
import { backupControls, backupReminderDue, daysSinceBackup } from "./files.js";
import { binEntries, binVaultEntry, hideEntry, unhideEntry, deleteFromBin, emptyBin, questStatusSelect, removeToVault, restoreEntry, restoreFromBin, vaultEntries } from "./lifecycle.js";
import { questNameTaken, activeQuests, backlogTasks, candidateQuests, checkpointStep, checkpoints, counted, dispQuest, findQuest, findTask, fmtHours, globalActual, isClosed, isDusty, isLate, isPinned, lateTasks, live, liveQuests, nextTask, openIssues, ordered, pinPage, planCounted, planned, pset, questMeta, questRemainingUnits, questTotalUnits, remainingUnits, short, sortTasks, taskEnd, taskStart, totalUnits, unpinPage, validPage, wl } from "./model.js";
import { addRowControls, buildDetail, setRowOpen } from "./quest-page.js";
import { APP_VERSION, changed, guildValues, makeQuest, quest, releaseFileUrl, save, state, ui } from "./state.js";
import { viewGuild, multiGuild, guildNameOf, newGuild, leadsGuild, guildOf } from "./guild-view.js";
import { pickGuild } from "./guilds-ui.js";
import { startTutorial } from "./tutorial.js";

/* views */
// Added to the plan after its quest started: a scope change, marked on the task itself.
// "1 of 3 steps", then "Est 6 h" -- with a bullet between them only when both show.
export function stepsAndEst(l3, t) {
  var steps = t.steps.length ? t.steps.filter(function (x) { return x.done; }).length + " of " + t.steps.length + " steps" : "";
  if (steps) l3.appendChild(el("span", null, steps));
  if (steps && t.est > 0) l3.appendChild(el("span", { "aria-hidden": "true" }, "\u00b7"));
  if (t.est > 0) l3.appendChild(el("span", null, "Est " + fmtHours(t.est)));
}

export function addedChip(t) {
  if (!t.added || !t.questId || t.added <= pset(t.questId).start) return null;
  return el("span", { "class": "chip added", title: "Added to the plan after this quest started" }, "Added " + fmt(parseISO(t.added)));
}

export function nextUpPanel() {
  var box = el("div", { "class": "panel" });
  var t = nextTask();
  if (!t) {
    var nb = backlogTasks().length;
    box.appendChild(el("p", { "class": "ptitle" }, nb ? "Nothing is scheduled." : (planCounted().length ? "All tasks complete!" : "No tasks yet.")));
    var emptyMeta = nb ? nb + (nb === 1 ? " item is" : " items are") + " waiting in the Backlog. Choose a " + wl() + " for one." : (planCounted().length ? "" : (candidateQuests().length || activeQuests().length ? "Start one with the + button." : "Start a candidate quest with the + button to add tasks."));
    if (emptyMeta) box.appendChild(el("p", { "class": "pmeta" }, emptyMeta));
    if (nb) { var ba = el("div", { "class": "actions" }); ba.appendChild(on(el("button", { type: "button", "class": "small primary", title: "Go to the Tasks page" }, "View all tasks"), "click", function () { go("schedule"); })); box.appendChild(ba); }
    return box;
  }
  box.appendChild(el("p", { "class": "ptitle" }, t.what));
  var meta = el("p", { "class": "pmeta" });
  var pname = dispQuest(t);
  if (validPage("quest:" + t.questId)) {
    var pl = el("button", { type: "button", "class": "textbtn qlink", title: "View this quest" }, pname);
    on(pl, "click", function () { go("quest:" + t.questId); });
    meta.appendChild(pl);
  } else meta.appendChild(el("b", null, pname));
  meta.appendChild(document.createTextNode(" · " + fmt(taskStart(t)) + " to " + fmt(taskEnd(t)) + " "));
  if (isLate(t)) meta.appendChild(el("span", { "class": "badge" }, "Overdue"));
  box.appendChild(meta);
  if (t.done) box.appendChild(el("p", { "class": "pline" }, "Done when: " + t.done));
  var open = t.steps.filter(function (s) { return !s.done; })[0];
  if (open && t.steps.length) box.appendChild(el("p", { "class": "pline" }, "Next step: " + open.text));
  var acts = el("div", { "class": "actions" });
  var canStart = t.status === "Not started";
  if (canStart) acts.appendChild(on(el("button", { type: "button", "class": "small primary", title: "Mark in progress" }, "Start"), "click", function () { t.status = "In progress"; changed(); }));
  acts.appendChild(on(el("button", { type: "button", "class": canStart ? "small" : "small primary", title: "View this task" }, "Open task"), "click", function () { openTask(t.id); }));
  box.appendChild(acts);
  return box;
}

export function pgrid() {
  var g = el("div", { "class": "pgrid" });
  g.put = function (node, col, row) { node.className = (node.className ? node.className + " " : "") + (col === 1 ? "cl" : "cr") + " r" + row; g.appendChild(node); return node; };
  return g;
}

export function overduePanel() {
  var late = lateTasks();
  var box = el("div");
  box.appendChild(el("h2", { "class": "first" }, "Overdue"));
  if (!late.length) {
    var none = el("div", { "class": "box", style: "margin-top:8px" });
    none.appendChild(el("p", { "class": "hint first" }, "Nothing is overdue.")); box.appendChild(none); return box;
  }
  var ul = el("ul", { "class": "tlist", style: "margin-top:8px" });
  late.forEach(function (t) {
    var li = el("li"); var b = el("button", { type: "button", "class": "item", title: "View this task" });
    b.appendChild(el("div", { "class": "l1" }, dispQuest(t) + " · Ended on " + fmt(taskEnd(t))));
    b.appendChild(el("div", { "class": "l2" }, t.what));
    on(b, "click", function () { openTask(t.id); }); li.appendChild(b); ul.appendChild(li);
  });
  box.appendChild(ul);
  return box;
}

export function burnParts(o) {
  o = o || {};
  var quest = o.quest;
  var h = el(o.level || "h2", null, "Burndown");
  var cb = el("div", { "class": "chartbox" }); var host = el("div"); cb.appendChild(host);
  var lg = el("div", { "class": "legend" });
  var l1 = el("span"); l1.appendChild(el("i", { "class": "p" })); l1.appendChild(document.createTextNode("Ideal"));
  var l2 = el("span"); l2.appendChild(el("i")); l2.appendChild(document.createTextNode("Actual"));
  lg.appendChild(l1); lg.appendChild(l2);
  cb.appendChild(lg);
  if (quest) drawQuestChart(host, quest, o.wide); else drawChart(host, o.wide);
  if (host.dataset.forecast) { var l4 = el("span"); l4.appendChild(el("i", { "class": "f" })); l4.appendChild(document.createTextNode("Forecast")); lg.appendChild(l4); }
  var l3 = el("span"); l3.appendChild(el("i", { "class": "s" })); l3.appendChild(document.createTextNode("Scope")); lg.appendChild(l3);
  var rn = quest ? questRemainingUnits(quest) : remainingUnits(), tot = quest ? questTotalUnits(quest) : totalUnits(), rb = el("div", { "class": "box" });
  var nbk = quest ? counted().filter(function (t) { return t.questId === quest.id && t.block === 0 && !t.issue; }).length : backlogTasks().length;
  rb.appendChild(el("p", { "class": "hint first remaining" }, "Remaining: " + rn + " of " + tot + (tot === 1 ? " task" : " tasks") + (nbk ? " | Backlog: " + nbk + " unscheduled " + (nbk === 1 ? "task" : "tasks") : "")));
  return { h: h, chart: cb, count: rb };
}

export function burnPanel(o) {
  var box = el("div"), b = burnParts(o);
  b.count.style.marginTop = "0";
  box.appendChild(b.h); box.appendChild(b.chart); box.appendChild(el("h2", null, "Stats")); box.appendChild(b.count);
  return box;
}

export function welcomeBox() {
  var box = el("div", { "class": "box welcomebox", style: "margin-bottom:22px" });
  box.appendChild(el("h2", { "class": "first", style: "margin-bottom:4px" }, "Welcome to Sidequest"));
  var welcomeHint = el("p", { "class": "hint first" });
  welcomeHint.appendChild(el("strong", null, "Your new adventure begins here!"));
  var blank = !state.quests.length;
  function strong(t) { return el("strong", null, t); }
  function txt(t) { return document.createTextNode(t); }
  if (blank) welcomeHint.appendChild(txt(" You’re looking at a blank slate now, but that won’t last long. Time to start questing!"));
  else {
    welcomeHint.appendChild(txt(" These sample quests are here for you to explore. Look around, make changes, and press / to search. You can edit the existing quests or, when you’re ready to start your own, open "));
    welcomeHint.appendChild(strong("Options")); welcomeHint.appendChild(txt(" and choose ")); welcomeHint.appendChild(strong("Start fresh")); welcomeHint.appendChild(txt("."));
  }
  welcomeHint.appendChild(txt(" Press ")); welcomeHint.appendChild(strong("Play tutorial")); welcomeHint.appendChild(txt(" for a short walkthrough of adding a quest, giving it a task, and starting it."));
  box.appendChild(welcomeHint);
  var acts = el("div", { "class": "actions" });
  if (!blank) acts.appendChild(on(el("button", { type: "button", "class": "small primary", id: "welcomeSettings", title: "Open Options" }, "Open Options"), "click", function () {
    go("settings");
    // The welcome text sends people here for Start fresh, so land on it.
    var h = $("startFreshHeading");
    if (h) { if (typeof h.scrollIntoView === "function") h.scrollIntoView(); h.focus({ preventScroll: true }); }
  }));
  acts.appendChild(on(el("button", { type: "button", "class": "small tutorialbtn", id: "welcomePlay", title: "Play the first-run walkthrough" }, "Play tutorial"), "click", function () { go("today"); startTutorial(); }));
  acts.appendChild(on(el("button", { type: "button", "class": "small", id: "welcomeDismiss", title: "Hide this welcome message" }, "Dismiss"), "click", function () { state.settings.hideWelcome = true; save(); renderView(); }));
  box.appendChild(acts);
  return box;
}

// Turns a notice box into a post-it note (the Workshop's posting card, with no offset); the wrapper casts its shadow.
// A notice's corner fold comes from its key, so it differs between notices but never changes on reload.
function noticeFold(key) {
  var h = 0;
  for (var i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) % 9973;
  return 37 + h % 29;
}
function postit(box, key) {
  var wrap = el("div", { "class": "postitwrap" });
  box.setAttribute("style", (box.getAttribute("style") || "") + ";" + pinStyle({ x: 0, y: 0, bend: noticeFold(key) }));
  box.classList.remove("box"); box.classList.add("posting"); wrap.appendChild(box);
  return wrap;
}
export function renderToday(root) {
  if (!state.settings.hideWelcome) root.appendChild(postit(welcomeBox(), "welcome"));
  if (availableUpdateVersion && state.settings.dismissedUpdateVersion !== availableUpdateVersion) root.appendChild(postit(updateBanner(), "update" + availableUpdateVersion));
  if (versionBannerDue()) root.appendChild(postit(versionBanner(), "version" + APP_VERSION));
  if (backupReminderDue()) root.appendChild(postit(backupReminder(), "backup"));
  var g = pgrid(), b = burnParts({});
  g.put(withHelp(el("h2", null, "Next up"), "next-up", "Next up"), 1, 1); g.put(nextUpPanel(), 1, 2); g.put(overduePanel(), 1, 3);
  var progress = el("div"); b.count.style.marginTop = "0";
  progress.appendChild(el("h2", { "class": "progresshead" }, "Stats")); progress.appendChild(b.count);
  g.put(b.h, 2, 1); g.put(b.chart, 2, 2); g.put(progress, 2, 3);
  root.appendChild(g);
}

// Shown when a newer db version stamp exists (checkForAppUpdate() in state.js). Dismissing records the version, so a later update gets its own notice.
export var bannerFit = null;

// The web app and installed app show this once after they update; hosted copies have the prompt banner above instead.
function versionBannerDue() { return !isHosted() && !!state.settings.seenVersion && state.settings.seenVersion !== APP_VERSION; }
function versionBanner() {
  var box = el("div", { "class": "box updatebanner", style: "margin-bottom:22px" });
  box.appendChild(el("h2", { "class": "first", style: "margin-bottom:4px" }, "Sidequest has leveled up!"));
  box.appendChild(el("p", { "class": "hint first" }, "You are now questing in version " + APP_VERSION + "."));
  var ar = el("div", { "class": "actions" });
  ar.appendChild(el("a", { href: "https://offware.io/sidequest/patch-notes.html", target: "_blank", rel: "noopener", "class": "btnlink small primary", title: "Read what changed in the patch notes, in a new tab" }, "Patch notes"));
  ar.appendChild(on(el("button", { type: "button", "class": "small", title: "Hide this notice" }, "Dismiss"), "click", function () {
    state.settings.seenVersion = APP_VERSION; save(); box.remove();
  }));
  box.appendChild(ar);
  return box;
}
export function updateBanner() {
  var box = el("div", { "class": "box updatebanner", style: "margin-bottom:22px" });
  box.appendChild(el("h2", { "class": "first", style: "margin-bottom:4px" }, "Sidequest has leveled up!"));
  box.appendChild(el("p", { "class": "hint first" }, "You are questing in version " + APP_VERSION + ", and Sidequest version " + availableUpdateVersion + " is ready to go. To update, copy the prompt below and paste it into your AI chat."));
  // The ?v= suffix makes the link a new address, so a fetch tool that cached an older copy cannot reuse it.
  var promptText = "Please update my Sidequest artifact with the latest version, keeping all of my existing data.\n" + releaseFileUrl(availableUpdateVersion);
  var field = el("textarea", { "class": "updateprompt", readonly: "readonly", rows: "1", "aria-label": "Update prompt to paste into your AI chat" });
  field.value = promptText;
  on(field, "focus", function () { field.select(); });
  box.appendChild(field);
  // Sized to its text (the long URL wraps on a phone), once it is in the page.
  function fit() { if (!field.isConnected) return; field.style.height = "auto"; field.style.height = field.scrollHeight + 2 + "px"; }
  // One listener at a time: Today redraws this banner on every change.
  if (bannerFit) window.removeEventListener("resize", bannerFit);
  bannerFit = fit;
  setTimeout(fit, 0); window.addEventListener("resize", fit);
  box.appendChild(el("p", { "class": "hint" }, "None of your data will be touched."));
  var ar = el("div", { "class": "actions" });
  function copyPrompt() {
    function fallback() { field.focus(); field.select(); try { document.execCommand("copy"); notify("Prompt copied."); } catch (e) { notify("Select the prompt and copy it."); } }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(promptText).then(function () { notify("Prompt copied."); }, fallback);
    else fallback();
  }
  ar.appendChild(on(el("button", { type: "button", "class": "small primary", title: "Copy the prompt" }, "Copy prompt"), "click", copyPrompt));
  ar.appendChild(el("a", { href: "https://offware.io/sidequest/patch-notes.html", target: "_blank", rel: "noopener", "class": "btnlink small", title: "Read what changed in the patch notes, in a new tab" }, "Patch notes"));
  ar.appendChild(on(el("button", { type: "button", "class": "small", title: "Hide this notice for this version" }, "Dismiss"), "click", function () {
    state.settings.dismissedUpdateVersion = availableUpdateVersion; save(); box.remove();
  }));
  box.appendChild(ar);
  return box;
}

// A notice at the top of Today once it has been two weeks without a backup, with the button right there.
export function backupReminder() {
  var n = daysSinceBackup(), box = el("div", { "class": "box backupreminder", style: "margin-bottom:22px" });
  box.appendChild(el("p", { "class": "first" }, state.settings.lastBackup ? "It has been " + n + " days since your last backup." : "You have used Sidequest for " + n + " days without saving a backup."));
  box.appendChild(el("p", { "class": "hint" }, "Your data is stored in this browser on this device. A backup file protects it if the browser’s data is ever cleared."));
  var msg = el("p", { "class": "msg schedulesmsg", role: "status", "aria-live": "polite" });
  backupControls(box, msg, function () { box.remove(); notify("Backup saved."); }, true);
  box.appendChild(msg);
  return box;
}

// On a phone a task opens and closes in place, one at a time, like a task on its quest's page.
function toggleTaskRow(t, li) {
  var prev = ui.sel, open = prev !== t.id;
  if (open && prev) { var pli = document.getElementById("ttask-" + prev), pt = findTask(prev); if (pli && pt) setRowOpen(pli, pt, false, false); }
  ui.sel = open ? t.id : null; ui.detail = open;
  setRowOpen(li, t, open, false);
}
export function taskRow(t) {
  var narrow = isNarrow(), open = narrow && t.id === ui.sel;
  var li = el("li", { id: "ttask-" + t.id });
  var b = el("button", { type: "button", "class": "item" + (isClosed(t) ? " done" : ""), title: "View this task" });
  if (narrow) b.setAttribute("aria-expanded", open ? "true" : "false");
  else if (t.id === ui.sel) b.setAttribute("aria-current", "true");
  var l1 = el("div", { "class": "l1 split" }), l1t = el("span"); l1t.appendChild(el("b", null, dispQuest(t)));
  if (t.block !== 0) l1t.appendChild(document.createTextNode(" · " + fmt(taskStart(t)) + " to " + fmt(taskEnd(t))));
  l1.appendChild(l1t);
  b.appendChild(l1);
  var l2 = el("div", { "class": "l2" });
  l2.appendChild(document.createTextNode(t.what));
  b.appendChild(l2);
  // The chips sit under the title, the Issue chip first.
  var l3 = el("div", { "class": "l3" });
  if (t.block === 0) l3.appendChild(el("span", { "class": "chip backlog" }, "Backlog"));
  if (t.issue) l3.appendChild(el("span", { "class": "chip issuechip" }, "Issue"));
  if (t.launch) l3.appendChild(el("span", { "class": "chip launchcrit" }, "Launch critical"));
  if (t.milestone) l3.appendChild(el("span", { "class": "chip milestonechip" }, "Milestone"));
  var tag1 = addedChip(t); if (tag1) l3.appendChild(tag1);
  stepsAndEst(l3, t);
  if (isLate(t)) l3.appendChild(el("span", { "class": "badge" }, "Overdue"));
  if (l3.childNodes.length) b.appendChild(l3);
  on(b, "click", function () { if (narrow) toggleTaskRow(t, li); else { ui.sel = t.id; ui.detail = true; renderView(); scrollTop(); } });
  li.appendChild(b); addRowControls(li, t);
  if (open) li.appendChild(buildDetail(t, true, false));
  return li;
}

// A one-line empty state in the same card the lists use.
export function emptyList(text) {
  var ul = el("ul", { "class": "list", style: "margin-top:0" });
  ul.appendChild(el("li", { "class": "hint" }, text));
  return ul;
}

// Most recently completed first, then Unpursued issues; ties keep the schedule order.
function completedTasks(list) {
  var key = function (t) { return t.status === "Completed" ? (t.doneAt ? parseISO(t.doneAt) : 0) : -1; };
  return sortTasks(list).sort(function (a, b) { return key(b) - key(a); });
}

// A Tasks page section heading with a Hide/Show button that carries the count. The choice is saved in settings.
function toggleHead(h, key, word, what, n) {
  var hidden = state.settings[key] === true, verb = hidden ? "Show" : "Hide";
  var hd = el("div", { "class": "sechead wraps" }), hb = el("div", { "class": "sechead-btns" });
  hb.appendChild(on(el("button", { type: "button", "class": "small", "data-focus": "toggle-" + key, title: verb + " " + what }, verb + " " + word + " (" + n + ")"), "click", function () { state.settings[key] = !hidden; setFocusKey("toggle-" + key); changed(); }));
  hd.appendChild(h); hd.appendChild(hb);
  return hd;
}

export function renderSchedule(root) {
  var o = ordered(), bl = backlogTasks();
  if (!o.length && !bl.length) {
    root.appendChild(emptyList(planCounted().length ? "No open tasks. A completed quest’s tasks stay on that quest’s page." : "No tasks yet. Use the + button to add one."));
    return;
  }
  // Resolved rows go to Completed, except one resolved during this visit, which stays put until the page changes.
  var inPlace = function (t) { return !isClosed(t) || !!ui.keepShown[t.id]; };
  var so = o.filter(inPlace), sb = bl.filter(inPlace), done = completedTasks(o.concat(bl).filter(function (t) { return !inPlace(t); }));
  var hideDone = state.settings.hideDoneTasks === true, hideBl = state.settings.hideBacklog === true;
  var shown = so.concat(hideBl ? [] : sb, hideDone ? [] : done);
  // A phone starts with every task closed; a wide screen always shows one in the pane.
  var narrow = isNarrow(), selShown = shown.some(function (t) { return t.id === ui.sel; });
  if (narrow) { if (ui.sel && !selShown) { ui.sel = null; ui.detail = false; } }
  else if (!selShown) { var nt = nextTask() || shown[0] || o[0] || bl[0]; ui.sel = nt.id; }
  var split = el("div", { "class": "split" + (!narrow && ui.detail ? " detail-open" : "") });
  var lp = el("div", { "class": "listpane" });
  var ul = el("ul", { "class": "tlist" });
  if (!so.length) ul.appendChild(el("li", { "class": "plain" }, sb.length ? "Nothing is scheduled. Choose a " + wl() + " for an item in the Backlog." : "No open tasks."));
  so.forEach(function (t) { ul.appendChild(taskRow(t)); });
  lp.appendChild(ul);
  if (sb.length) {
    lp.appendChild(toggleHead(withHelp(el("h2", { "class": "sechead-h", id: "h-tasks-backlog" }, "Backlog"), "backlog", "Backlog"), "hideBacklog", "backlog", "tasks without a due date", sb.length));
    if (!hideBl) {
      lp.appendChild(el("p", { "class": "hint" }, "All tasks that don’t have a due date yet."));
      var bul = el("ul", { "class": "tlist", style: "margin-top:10px", "aria-labelledby": "h-tasks-backlog" });
      sb.forEach(function (t) { bul.appendChild(taskRow(t)); });
      lp.appendChild(bul);
    }
  }
  if (done.length) {
    lp.appendChild(toggleHead(el("h2", { "class": "sechead-h", id: "h-tasks-done" }, "Completed"), "hideDoneTasks", "completed", "completed tasks and issues", done.length));
    if (!hideDone) {
      var dul = el("ul", { "class": "tlist", style: "margin-top:10px", "aria-labelledby": "h-tasks-done" });
      done.forEach(function (t) { dul.appendChild(taskRow(t)); });
      lp.appendChild(dul);
    }
  }
  split.appendChild(lp); root.appendChild(split);
  if (narrow) return;
  var dp = el("div", { "class": "detailpane" }); dp.appendChild(buildDetail(findTask(ui.sel)));
  split.appendChild(dp);
  // A pane taller than the window scrolls with the page until its bottom shows, then pins.
  dp.style.top = Math.min(84, window.innerHeight - dp.offsetHeight - 16) + "px";
}

// The status dropdown in its own cell, so a narrow row can center it on the title's first two lines (styles.css).
function statusCell(q) { var c = el("div", { "class": "qsel" }); c.appendChild(questStatusSelect(q, "queststatus-" + q.id)); return c; }
// Pin/Unpin for a quest, shared by In progress and the Quests list.
export function questPinButton(key, name) {
  var pinned = isPinned(key);
  return on(el("button", { type: "button", "class": "small pintoggle" + (pinned ? " on" : ""), "aria-pressed": pinned ? "true" : "false", "aria-label": (pinned ? "Unpin " : "Pin ") + name, title: pinned ? "Unpin from the " + (isHosted() ? "main menu" : "sidebar") : "Pin to the " + (isHosted() ? "main menu" : "sidebar") }, pinned ? "Unpin" : "Pin"), "click", function () { if (pinned) unpinPage(key); else pinPage(key); });
}

export function dustChip() { return el("span", { "class": "chip dust", style: "margin-left:8px", title: "No activity for a while" }, "Gathering dust"); }

export function questRow(r) {
  var li = el("li", { "data-quest": r.id }), row = el("div", { "class": "crow oneline" });
  var nm = el("div", { "class": "qname" }), title = el("div", { "class": "qtitle" });
  var link = el("button", { type: "button", "class": "textbtn qlink", style: "font-weight:600", title: "View this quest" }, r.name);
  on(link, "click", function () { go(r.key); });
  title.appendChild(link);
  var rq = findQuest(r.key.slice(6));
  if (rq && isDusty(rq)) title.appendChild(dustChip());
  nm.appendChild(title);
  nm.appendChild(el("p", { "class": "hint", style: "margin-top:2px" }, r.meta));
  row.appendChild(nm);
  var acts = el("div", { "class": "li-actions stack" });
  var sq = findQuest(r.key.slice(6));
  if (sq) acts.appendChild(statusCell(sq));
  // A completed quest is unpinned when it completes, so it has no Pin button.
  if (!r.complete) acts.appendChild(questPinButton(r.key, r.name));
  row.appendChild(acts);
  li.appendChild(row);
  return li;
}

// Quests that are not In progress and not Candidates: the Completed ones.
export function questRowsOutsideProgress(excludeIds) {
  return liveQuests().filter(function (p) { return p.status === "complete" && (!excludeIds || excludeIds.indexOf(p.id) < 0); }).map(function (p) { return { id: p.id, key: "quest:" + p.id, name: p.name, meta: questMeta(p), complete: p.status === "complete" }; });
}

// Puts a "?" button inside a heading, after its text.
export function withHelp(h, id, name) { h.className = (h.className ? h.className + " " : "") + "hasq"; h.appendChild(helpLink(id, name)); return h; }

export function questListSection(title, rows, first, term) {
  var sec = el("div"), h = el("h2", first ? { "class": "first" } : null, title);
  sec.appendChild(term ? withHelp(h, term[0], term[1]) : h);
  var ul = el("ul", { "class": "list" });
  rows.forEach(function (r) { ul.appendChild(questRow(r)); });
  sec.appendChild(ul);
  return sec;
}

export function completedSection(rows, first) { return questListSection("Completed", rows, first); }

export function standingBlock() {
  // Every Active quest is In progress, whether or not it has open dated tasks.
  var groups = {}, order = [];
  activeQuests().forEach(function (q) { var g = { questId: q.id, name: q.name, open: 0, first: null }; groups[q.id] = g; order.push(g); });
  ordered().forEach(function (t) {
    if (isClosed(t)) return;
    var g = groups[t.questId]; if (!g) return;
    g.open++; if (!g.first) g.first = t;
  });
  // Quests with a next task come first, soonest first; the rest follow by name.
  order.sort(function (x, y) {
    if (x.first && y.first) return taskStart(x.first) - taskStart(y.first);
    if (x.first || y.first) return x.first ? -1 : 1;
    return x.name < y.name ? -1 : x.name > y.name ? 1 : 0;
  });
  var questIds = order.map(function (g) { return g.questId; });
  if (!order.length) return { node: null, questIds: questIds };
  var wrap = el("div");
  wrap.appendChild(withHelp(el("h2", { "class": "first" }, "In progress"), "in-progress", "In progress"));
  var box = el("div", { "class": "box", style: "margin-top:10px" });
  var ul = el("ul", { "class": "standing" });
  order.forEach(function (g) {
    var li = el("li", { "data-quest": g.questId }), row = el("div", { "class": "srow" }), textWrap = el("div", { "class": "qname" });
    var nm = el("button", { type: "button", "class": "textbtn qlink", title: "View this quest" }, g.name);
    on(nm, "click", function () { go(validPage("quest:" + g.questId) ? "quest:" + g.questId : "projects"); });
    var qt = el("div", { "class": "qtitle" }); qt.appendChild(nm); textWrap.appendChild(qt);
    var dq = findQuest(g.questId);
    if (dq && isDusty(dq)) qt.appendChild(dustChip());
    var nx = el("div", { "class": "snext" }), oi = openIssues(g.questId).length;
    var issues = oi ? " · " + oi + " open " + (oi === 1 ? "issue" : "issues") : "";
    if (g.first) {
      nx.appendChild(document.createTextNode("Next up: "));
      var tl = el("button", { type: "button", "class": "textbtn", title: "View this task" }, short(g.first.what, 90));
      on(tl, "click", function () { openTask(g.first.id); });
      nx.appendChild(tl);
      // The date and counts follow Next up on a wide screen and take their own line on a narrow one (styles.css).
      nx.appendChild(el("span", { "class": "sdetail" }, fmt(taskStart(g.first)) + " · " + g.open + " open " + (g.open === 1 ? "task" : "tasks") + issues));
    } else nx.appendChild(el("span", { "class": "sdetail alone" }, "No scheduled tasks" + issues));
    textWrap.appendChild(nx);
    var acts = el("div", { "class": "li-actions stack" });
    if (dq) acts.appendChild(statusCell(dq));
    acts.appendChild(questPinButton("quest:" + g.questId, g.name));
    row.appendChild(textWrap); row.appendChild(acts);
    li.appendChild(row); ul.appendChild(li);
  });
  box.appendChild(ul); wrap.appendChild(box);
  return { node: wrap, questIds: questIds };
}

export function candidatesSection(first) {
  var sec = el("div");
  var head = el("div", { "class": "sechead wraps" + (first ? " first" : "") });
  head.appendChild(withHelp(el("h2", { "class": "sechead-h" }, "Candidate quests"), "candidate-quest", "Candidate quest"));
  var btns = aiButtons();
  btns.insertBefore(on(el("button", { type: "button", "class": "small primary", id: "newCandidateBtn", title: "Add a new quest" }, "New quest"), "click", function () { questDialog(); }), btns.firstChild);
  head.appendChild(btns);
  sec.appendChild(head);
  var list = el("ul", { "class": "list" });
  var cs = candidateQuests();
  if (!cs.length) list.appendChild(el("li", { "class": "hint" }, "No candidate quests yet. Start one with the + button."));
  cs.forEach(function (cd) {
    var li = el("li", { "data-quest": cd.id }), row = el("div", { "class": "crow oneline" });
    var nmWrap = el("div", { "class": "qname" });
    var nm = el("button", { type: "button", "class": "textbtn qlink", title: "View this candidate" }, cd.name);
    on(nm, "click", function () { go("quest:" + cd.id); });
    var ct = el("div", { "class": "qtitle" }); ct.appendChild(nm); nmWrap.appendChild(ct);
    if (cd.notes) nmWrap.appendChild(el("p", { "class": "cnote notetext noteclamp", style: "margin-left:0" }, cd.notes));
    row.appendChild(nmWrap);
    var acts = el("div", { "class": "li-actions stack" });
    acts.appendChild(statusCell(cd));
    row.appendChild(acts); li.appendChild(row);
    list.appendChild(li);
  });
  sec.appendChild(list);
  return sec;
}

export function renderQuests(root) {
  var standing = standingBlock();
  var rows = questRowsOutsideProgress(standing.questIds);
  var first = true;
  function lead() { var f = first; first = false; return f; }
  if (standing.node) { root.appendChild(standing.node); first = false; }
  root.appendChild(candidatesSection(lead()));
  if (rows.length) root.appendChild(completedSection(rows, false));
}

// Each idea carries the offsets and curl size it was given when it was created (newPin in dom.js).
export function pinStyle(pin) {
  pin = pin || { x: 0, y: 0, bend: 62 };
  return "--rx:" + pin.x + ";--ry:" + pin.y + ";--bend:" + pin.bend + "px;--bbox:" + Math.round(pin.bend * 1.2) + "px";
}

export function renderWorkshop(root) {
  var hd = el("div", { "class": "sechead workshophead" });
  hd.appendChild(on(el("button", { type: "button", "class": "small primary", title: "Add new idea" }, "Add idea"), "click", function () { ideaDialog(); })); root.appendChild(hd);
  var pl = el("ul", { "class": "list pinboard", style: "margin-top:12px" });
  var ps = live(state.workshop);
  if (!ps.length) pl.appendChild(el("li", { "class": "hint" }, "No ideas yet. Add one with the Add idea button."));
  ps.forEach(function (p) {
    var li = el("li", { "class": "posting", style: pinStyle(p.pin) }), row = el("div", { "class": "crow oneline" });
    var nm = el("div", { style: "flex:1 1 200px" });
    // The title is the keyboard's way in; a click anywhere else on the card, buttons aside, opens it too.
    var title = el("button", { type: "button", "class": "textbtn ideatitle", title: "Open this idea" }, p.text);
    nm.appendChild(title);
    on(li, "click", function (e) { if (e.target === title || !e.target.closest("button")) ideaDialog(p); });
    if (p.created) {
      var made = el("span", { "class": "hint ideamade" });
      made.appendChild(el("span", { "class": "ideadot", "aria-hidden": "true" }, "· "));
      made.appendChild(document.createTextNode("Created on " + fmtY(parseISO(p.created))));
      nm.appendChild(made);
    }
    if (p.note) nm.appendChild(el("p", { "class": "hint notetext noteclamp", style: "margin-top:2px" }, p.note));
    row.appendChild(nm);
    var acts = el("div", { "class": "li-actions" });
    // Ideas are personal, so with more than one guild the new quest's guild is asked for.
    function makeIn(g) {
      var clash = questNameTaken(p.text, null, g);
      if (clash) { notify("A quest named “" + clash.name + "” already exists" + (g ? " in " + guildNameOf(g) : "") + ". Rename this idea first.", null, "problem"); return; }
      state.workshop = state.workshop.filter(function (x) { return x.id !== p.id; });
      state.quests.push(makeQuest(uid(), p.text, "candidate", { notes: p.note, start: iso(TODAY), guild: g })); changed();
      notify(g ? "“" + p.text + "” is now a candidate quest in " + guildNameOf(g) + "." : "“" + p.text + "” is now a candidate quest. Find it under Candidate quests on the Quests page.");
    }
    acts.appendChild(on(el("button", { type: "button", "class": "small primary", title: "Make this a candidate quest" }, "Make quest"), "click", function () {
      if (multiGuild()) pickGuild("Make quest", "Which guild should “" + p.text + "” go to?", makeIn);
      else makeIn(newGuild());
    }));
    var rm = el("button", { type: "button", "class": "small danger", title: "Send this idea to the Vault" }, "Vault");
    on(rm, "click", function () { removeToVault(p, "Idea"); });
    acts.appendChild(rm); row.appendChild(acts); li.appendChild(row); pl.appendChild(li);
  });
  root.appendChild(pl);
}

// A milestone diamond opens the task it's flagged on, same as any other task.
export function wireMilestoneDiamonds(node) {
  Array.prototype.forEach.call(node.querySelectorAll(".ms[data-ms-id]"), function (d) {
    var id = d.getAttribute("data-ms-id");
    on(d, "click", function () { openTask(id); });
    on(d, "keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openTask(id); } });
  });
}

export function renderTimeline(root) {
  var r = rangeBlock(); root.appendChild(r.node);
  wireMilestoneDiamonds(r.node);
  root.appendChild(el("h2", null, "Milestones"));
  var mbox = el("div", { "class": "box", style: "margin-top:10px" });
  var ul = el("ul", { "class": "mslist" });
  if (!r.milestones.length) ul.appendChild(el("li", { "class": "hint" }, "No milestones set. Mark any open task as a milestone."));
  r.milestones.slice().sort(function (a, b) { return a.date - b.date; }).forEach(function (m) {
    var li = el("li"); li.appendChild(el("span", { "class": "d" }, fmtY(m.date)));
    var mtext = el("span", { style: "flex:1 1 auto" });
    var ml = el("button", { type: "button", "class": "textbtn qlink", title: "Open this task" }, m.text); on(ml, "click", function () { openTask(m.id); }); mtext.appendChild(ml);
    li.appendChild(mtext);
    ul.appendChild(li);
  });
  mbox.appendChild(ul); root.appendChild(mbox);
  root.appendChild(burnPanel({ wide: true, level: "h2" }));
  root.appendChild(withHelp(el("h2", null, "Task counts"), "task-counts", "Task counts"));
  var wrap = el("div", { "class": "tablewrap weekly" }); var table = el("table");
  var cps = checkpoints(), ga = globalActual(cps), stepMs = checkpointStep() * DAY;
  var thead = el("thead"); var hr = el("tr"); [stepMs === 7 * DAY ? "Week starting" : "Date", "Planned remaining", "Actual remaining", "Tasks in scope", "Scope change"].forEach(function (h) { hr.appendChild(el("th", null, h)); }); thead.appendChild(hr); table.appendChild(thead);
  var body = el("tbody"), prevScope = null;
  cps.forEach(function (ms, i) {
    var tr = el("tr"); tr.appendChild(el("td", null, fmt(ms))); tr.appendChild(el("td", null, String(planned(ms))));
    var live = ms <= TODAY && TODAY < ms + stepMs;
    [ga.actual[i], ga.scope[i]].forEach(function (v) {
      var td = el("td");
      if (v !== null) td.appendChild(el("span", live ? { title: "Counted from your tasks right now" } : null, String(v)));
      else td.appendChild(el("span", { "class": "hint" }, ms > TODAY ? "" : "Not recorded"));
      tr.appendChild(td);
    });
    // Added or removed work, compared with the previous point that has a count.
    var sc = ga.scope[i], diff = sc !== null && prevScope !== null ? sc - prevScope : 0, tdc = el("td");
    tdc.appendChild(el("span", { "class": "scopechg", style: "--n:" + Math.min(Math.abs(diff), 10) }, diff > 0 ? "+" + diff : diff < 0 ? "\u2212" + (-diff) : ""));
    tr.appendChild(tdc);
    if (sc !== null) prevScope = sc;
    body.appendChild(tr);
  });
  table.appendChild(body); wrap.appendChild(table); root.appendChild(wrap);
}

/* vault */
export var KIND_LABEL = { quest: "Quest", idea: "Idea" };

export var KIND_FILTERS = [["all", "All"], ["quest", "Quests"], ["idea", "Ideas"]];

// The Bin is reached only from this button on the Vault page.
function binButton() {
  var n = binEntries().length;
  var b = el("button", { type: "button", "class": "small", title: "Open the Bin, where deleted quests and ideas wait before they’re deleted for good" }, "Bin" + (n ? " (" + n + ")" : ""));
  return on(b, "click", function () { go("bin"); });
}

export function renderVault(root) {
  var every = vaultEntries(), hidden = every.filter(function (e) { return e.hidden; }), all = every.filter(function (e) { return !e.hidden; });
  var filter = ui.vaultFilter || "all";
  if (filter === "hidden" && !hidden.length) filter = "all";
  var counts = { all: all.length, hidden: hidden.length }; all.forEach(function (e) { counts[e.kind] = (counts[e.kind] || 0) + 1; });
  var bar = el("div", { "class": "pagebar" }), bb = binButton();
  bb.classList.add("push");
  // A shared guild's Bin is its Guildmaster's.
  if (!leadsGuild(viewGuild())) bb.hidden = true;
  var filters = hidden.length ? KIND_FILTERS.concat([["hidden", "Hidden"]]) : KIND_FILTERS;
  if (!every.length) {
    bar.appendChild(bb); root.appendChild(bar);
    root.appendChild(emptyList("The Vault is empty. This is where you can store ideas and quests you’re no longer actively working on but may want to keep."));
    return;
  }
  // The filters and the Bin button share one row; only the filters are in the group.
  var chips = el("div", { role: "group", "aria-label": "Filter the Vault", style: "display:flex;flex-wrap:wrap;gap:var(--space-8)" });
  filters.forEach(function (f) {
    var b = el("button", { type: "button", "class": "chipbtn", "aria-pressed": filter === f[0] ? "true" : "false" }, f[1] + " (" + (counts[f[0]] || 0) + ")");
    on(b, "click", function () { ui.vaultFilter = f[0]; renderView(); });
    chips.appendChild(b);
  });
  bar.appendChild(chips); bar.appendChild(bb);
  root.appendChild(bar);
  var shown = filter === "hidden" ? hidden : all.filter(function (e) { return filter === "all" || e.kind === filter; });
  if (!shown.length) { root.appendChild(emptyList("Nothing of that kind in the Vault.")); return; }
  var ul = el("ul", { "class": "list" });
  shown.forEach(function (e) {
    var li = el("li"), row = el("div", { "class": "crow", style: "align-items:center" });
    var info = el("div", { style: "flex:1 1 220px" });
    // Quests link to their read-only vaulted page; Ideas have no page.
    if (e.kind === "quest") {
      var tl = el("button", { type: "button", "class": "textbtn qlink", style: "font-weight:600", title: "View this quest" }, e.title);
      on(tl, "click", function () { go("quest:" + e.item.id); });
      info.appendChild(tl);
    } else info.appendChild(el("span", { style: "font-weight:600" }, e.title));
    info.appendChild(el("span", { "class": "chip", style: "margin-left:8px" }, KIND_LABEL[e.kind]));
    if (e.kind === "quest" && e.item.status === "complete") info.appendChild(el("span", { "class": "chip questcomplete", style: "margin-left:8px" }, "Complete"));
    info.appendChild(el("p", { "class": "hint", style: "margin-top:4px" }, (e.item.vault.why === "done" ? "Completed " : "Vaulted ") + fmtY(parseISO(e.item.vault.at))));
    row.appendChild(info);
    var acts = el("div", { "class": "li-actions" });
    // In a shared guild only the Guildmaster brings a vaulted quest back.
    if (e.kind !== "quest" || leadsGuild(guildOf(e.item))) acts.appendChild(on(el("button", { type: "button", "class": "small primary", title: "Restore this " + e.kind }, "Restore"), "click", function () { restoreEntry(e); }));
    // In a shared guild only the Guildmaster deletes; a member hides the quest from their own Vault.
    if (e.hidden) acts.appendChild(on(el("button", { type: "button", "class": "small", title: "Show this quest in your Vault again" }, "Unhide"), "click", function () { unhideEntry(e); }));
    else if (e.kind === "quest" && !leadsGuild(guildOf(e.item))) acts.appendChild(on(el("button", { type: "button", "class": "small", title: "Hide this quest from your Vault; the guild keeps it" }, "Hide"), "click", function () { hideEntry(e); }));
    else acts.appendChild(on(el("button", { type: "button", "class": "small danger", title: "Send this " + e.kind + " to the Bin" }, "Send to Bin"), "click", function () { binVaultEntry(e); }));
    row.appendChild(acts); li.appendChild(row); ul.appendChild(li);
  });
  root.appendChild(ul);
}

/* bin */
export function renderBin(root) {
  var days = guildValues(viewGuild()).binDays, entries = binEntries();
  var bar = el("div", { "class": "pagebar" });
  bar.appendChild(on(el("button", { type: "button", "class": "small", title: "Back to the Vault" }, "Back to the Vault"), "click", function () { go("vault"); }));
  root.appendChild(bar);
  if (!entries.length) { root.appendChild(emptyList("The Bin is empty. Quests and ideas removed from the Vault appear here until they’re permanently deleted after the duration set in Options.")); return; }
  var ul = el("ul", { "class": "list" });
  entries.forEach(function (b) {
    var li = el("li"), row = el("div", { "class": "crow", style: "align-items:center" });
    var info = el("div", { style: "flex:1 1 220px" });
    info.appendChild(el("span", { style: "font-weight:600" }, b.title || "(untitled)"));
    info.appendChild(el("span", { "class": "chip", style: "margin-left:8px" }, KIND_LABEL[b.kind]));
    info.appendChild(el("p", { "class": "hint", style: "margin-top:4px" }, "Sent to the Bin " + fmtY(parseISO(b.at)) + ". Permanently deleted after " + fmtY(parseISO(b.at) + days * DAY) + "."));
    row.appendChild(info);
    var acts = el("div", { "class": "li-actions" });
    acts.appendChild(on(el("button", { type: "button", "class": "small primary", title: "Send this " + b.kind + " back to the Vault" }, "Send to Vault"), "click", function () { restoreFromBin(b); }));
    acts.appendChild(on(el("button", { type: "button", "class": "small danger", title: "Delete this " + b.kind + " forever (can’t be undone)" }, "Delete forever"), "click", function () { deleteFromBin(b); }));
    row.appendChild(acts); li.appendChild(row); ul.appendChild(li);
  });
  root.appendChild(ul);
  // Kept below the list: the top right is where the Vault's Bin button sits, so a second click would land here.
  root.appendChild(on(el("button", { type: "button", "class": "small danger", style: "margin-top:16px", title: "Permanently delete everything in the Bin" }, "Empty the Bin"), "click", emptyBin));
}

// Set by app.js after checkForAppUpdate() resolves; null unless a newer
// version's stamp was found in meta/version (Claude artifact build only).
export var availableUpdateVersion = null;

export function setAvailableUpdateVersion(v) { availableUpdateVersion = v; }
