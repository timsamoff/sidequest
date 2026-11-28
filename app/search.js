import { state, ui } from "./state.js";
import { fmt, parseISO } from "./dates.js";
import { taskStart, taskEnd, dispQuest, liveQuests, questMeta, short, validPage, findStep, inGuild } from "./model.js";
import { showsQuest } from "./guild-view.js";
import { $, el, on, scrollTop } from "./dom.js";
import { go, openTask, renderAll } from "./app.js";
import { setJobDone, showJob } from "./errands.js";

/* search */
export var SEARCH_LABELS = { task: "Tasks", step: "Steps", quest: "Quests", idea: "Ideas", job: "Errands", decision: "Decisions" };
export var SEARCH_ORDER = ["task", "step", "quest", "idea", "job", "decision"];
export var searchFlat = [];
export function escRe(t) { return t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
export function searchTerms(q) { return q.toLowerCase().split(/\s+/).filter(Boolean); }
export function highlight(text, terms) {
  var frag = document.createDocumentFragment();
  if (!terms.length) { frag.appendChild(document.createTextNode(text)); return frag; }
  var parts = text.split(new RegExp("(" + terms.map(escRe).join("|") + ")", "gi"));
  parts.forEach(function (part, i) { if (!part) return; if (i % 2 === 1) frag.appendChild(el("mark", null, part)); else frag.appendChild(document.createTextNode(part)); });
  return frag;
}
export function snippetOf(text, terms) {
  var flat = text.replace(/\s+/g, " "), low = flat.toLowerCase(), at = -1;
  terms.forEach(function (t) { var i = low.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i; });
  if (at < 0) return null;
  var a = Math.max(0, at - 40), b = Math.min(flat.length, at + 110);
  return (a > 0 ? "…" : "") + flat.slice(a, b) + (b < flat.length ? "…" : "");
}
export function searchAll(q, includeVault) {
  var terms = searchTerms(q), groups = {};
  SEARCH_ORDER.forEach(function (k) { groups[k] = []; });
  function consider(kind, title, fields, sub, open, vault, fieldLabels) {
    if (vault && !includeVault) return;
    var hay = [title].concat(fields).filter(Boolean).join("\n").toLowerCase();
    for (var i = 0; i < terms.length; i++) if (hay.indexOf(terms[i]) < 0) return;
    var tl = title.toLowerCase(), inTitle = terms.every(function (t) { return tl.indexOf(t) >= 0; });
    var snip = null;
    for (var j = 0; j < fields.length; j++) {
      var lbl = fieldLabels ? fieldLabels[j] : "";
      if (!fields[j] || !lbl) continue;
      var sn = snippetOf(fields[j], terms); if (sn) { snip = { label: lbl, text: sn }; break; }
    }
    var rec = { kind: kind, title: title, sub: sub, snip: snip, vault: !!vault, score: inTitle ? 2 : 0, idx: groups[kind].length, open: open };
    groups[kind].push(rec);
    return rec;
  }
  state.tasks.forEach(function (t) {
    if (!inGuild(t)) return;
    var dates = t.block === 0 ? "" : fmt(taskStart(t)) + " to " + fmt(taskEnd(t));
    var when = t.issue ? "Issue" + (dates ? " · " + dates : "") : (dates || "Backlog");
    consider("task", t.what, [t.notes, t.done, dispQuest(t)], dispQuest(t) + " · " + when + " · " + t.status, function () { if (t.vault) go("vault"); else openTask(t.id); }, !!t.vault, ["Notes", "Done when", ""]);
    t.steps.forEach(function (st) {
      consider("step", st.text, [], "Step of " + dispQuest(t) + ": " + short(t.what, 50) + (st.done ? " · done" : ""), function () { if (t.vault) go("vault"); else openTask(t.id); }, !!t.vault);
    });
  });
  liveQuests().forEach(function (p) {
    consider("quest", p.name, [p.notes], questMeta(p), function () { go(validPage("quest:" + p.id) ? "quest:" + p.id : "projects"); }, false, ["Notes"]);
  });
  state.quests.forEach(function (p) { if (p.vault && showsQuest(p)) consider("quest", p.name, [p.notes], "Vaulted quest", function () { go("vault"); }, true, ["Notes"]); });
  state.workshop.forEach(function (p) { consider("idea", p.text, [p.note], "Workshop", function () { go(p.vault ? "vault" : "workshop"); }, !!p.vault, ["Note"]); });
  state.jobs.forEach(function (j) {
    var rec = consider("job", j.text, [], j.done ? "Errands · completed" : "Errands" + (j.due ? " · due " + fmt(parseISO(j.due)) : ""), function () { showJob(j.id); go("jobs"); }, false);
    if (rec) rec.job = j;
  });
  // Quest comes from following Decision -> Step -> Task -> Quest.
  state.decisions.forEach(function (d) {
    var ls = findStep(d.step);
    if (ls && !inGuild(ls.t)) return;
    consider("decision", d.q, [d.a], d.a ? "Decided" : "Open", function () { if (d.vault) go("vault"); else if (ls) openTask(ls.t.id); else go("projects"); }, !!d.vault, ["Answer"]);
  });
  SEARCH_ORDER.forEach(function (k) { groups[k].sort(function (a, b) { return b.score - a.score || a.idx - b.idx; }); });
  return { terms: terms, groups: groups };
}
export function updateSearchResults() {
  var box = $("searchResults"); if (!box) return;
  box.innerHTML = ""; searchFlat.length = 0;
  var status = $("searchStatus"), q = ui.query.trim();
  if (!q) { if (status) status.textContent = ""; box.appendChild(el("p", { "class": "hint" }, "Type to search tasks, steps, notes, quests, ideas, errands, and decisions. Enter opens the first result.")); return; }
  var res = searchAll(q, ui.searchVault), total = 0;
  SEARCH_ORDER.forEach(function (k) { total += res.groups[k].length; });
  if (status) status.textContent = total + (total === 1 ? " result" : " results");
  if (!total) {
    box.appendChild(el("p", { "class": "hint" }, "No matches for “" + q + "”." + (ui.searchVault ? "" : " Try including the Vault.")));
    return;
  }
  var CAP = 30;
  SEARCH_ORDER.forEach(function (k) {
    var list = res.groups[k]; if (!list.length) return;
    var sec = el("section", { "class": "sgroup", "data-kind": k });
    sec.appendChild(el("h3", null, SEARCH_LABELS[k] + " (" + list.length + ")"));
    var ul = el("ul", { "class": "tlist", style: "margin-top:10px" });
    list.slice(0, CAP).forEach(function (r) {
      searchFlat.push(r);
      var li = el("li"), b = el("button", { type: "button", "class": "item", title: "Open this result" });
      var l1 = el("div", { "class": "l1" }); l1.appendChild(document.createTextNode(r.sub)); if (r.vault) { l1.appendChild(document.createTextNode(" ")); l1.appendChild(el("span", { "class": "chip vault" }, "Vaulted")); }
      b.appendChild(l1);
      var l2 = el("div", { "class": "l2" }); l2.appendChild(highlight(r.title, res.terms)); b.appendChild(l2);
      if (r.snip) { var sn = el("div", { "class": "snip" }); if (r.snip.label) sn.appendChild(document.createTextNode(r.snip.label + ": ")); sn.appendChild(highlight(r.snip.text, res.terms)); b.appendChild(sn); }
      on(b, "click", function () { r.open(); });
      if (r.job) {
        // An errand result carries its own checkbox, so it can be completed or restored without leaving the search.
        var cb = el("input", { type: "checkbox", "aria-label": (r.job.done ? "Restore errand: " : "Complete errand: ") + r.job.text }); cb.checked = r.job.done;
        on(cb, "change", function () { setJobDone(r.job, cb.checked, li); });
        li.className = "sjob"; li.appendChild(cb);
      }
      li.appendChild(b); ul.appendChild(li);
    });
    sec.appendChild(ul);
    if (list.length > CAP) sec.appendChild(el("p", { "class": "hint" }, (list.length - CAP) + " more. Add a word to narrow the search."));
    box.appendChild(sec);
  });
}
export function setQuery(q, from) {
  ui.query = q;
  var sb = $("searchBox"), mb = $("searchMain");
  if (sb && from !== "side") sb.value = q;
  if (mb && from !== "main") mb.value = q;
}
export function openSearch(focusMain) {
  if (ui.view !== "search") { ui.prev = ui.view; ui.view = "search"; ui.detail = false; renderAll(); scrollTop(); }
  if (focusMain) { var m = $("searchMain"); if (m) m.focus(); }
}
export function closeSearch() { setQuery("", ""); ui.view = ui.prev || "today"; if (ui.view === "search") ui.view = "today"; renderAll(); scrollTop(); }
export function firstResult() { return searchFlat[0] || null; }
export function wireSearchInput(inp, from) {
  on(inp, "input", function () {
    setQuery(inp.value, from);
    if (!ui.query.trim() && from === "side") { if (ui.view === "search") closeSearch(); return; }
    if (ui.view !== "search") openSearch(false); else updateSearchResults();
  });
  on(inp, "keydown", function (e) {
    if (e.key === "Escape") { e.preventDefault(); setQuery("", ""); if (ui.view === "search") closeSearch(); inp.blur(); }
    else if (e.key === "Enter") { var r = firstResult(); if (r) { e.preventDefault(); r.open(); } }
  });
}
export function focusSearch() {
  var box = $("searchBox");
  if (box && box.offsetParent !== null) { box.focus(); box.select(); return; }
  openSearch(true);
}
export function renderSearch(root) {
  var bar = el("div", { "class": "searchbar" });
  var inp = el("input", { type: "search", id: "searchMain", placeholder: "Search all quests", "aria-label": "Search", autocomplete: "off" }); inp.value = ui.query;
  wireSearchInput(inp, "main"); bar.appendChild(inp);
  var lab = el("label"), cb = el("input", { type: "checkbox", id: "searchVault" }); cb.checked = ui.searchVault;
  on(cb, "change", function () { ui.searchVault = cb.checked; updateSearchResults(); });
  lab.appendChild(cb); lab.appendChild(document.createTextNode("Include the Vault")); bar.appendChild(lab);
  root.appendChild(bar);
  root.appendChild(el("p", { "class": "msg", id: "searchStatus", role: "status", "aria-live": "polite" }));
  root.appendChild(el("div", { id: "searchResults" }));
  updateSearchResults();
}
