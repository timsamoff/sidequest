import { state, callingCard } from "./state.js";
import { guildOf } from "./guild-view.js";
import { fmt, fmtY, iso, parseISO, TODAY } from "./dates.js";
import {
  wl, pset, linkedQuests, questBurn, questBurnTasks, isLate,
  taskStart, taskEnd, questEstimate, fmtHours, fmtHoursLong, live,
  blockForDate, blockStartFor, blockEndFor, milestoneTasks, isClosed
} from "./model.js";
import { scopeSteps } from "./chart.js";
import { phoneHref } from "./phone.js";
import { isEmail } from "./dom.js";

/* Client export: a single, self-contained, read-only HTML file for sharing one
   quest, with chart data precomputed here so the exported file only draws numbers, never recomputes scheduling math. */

// Tasks, steps, and the quest's fields, frozen to plain data. Does not
// walk linked quests -- buildExportTree() does that, with the cycle guard.
function snapshotTasks(p) {
  return questBurnTasksOrdered(p).filter(function (t) { return !t.issue; }).map(function (t) {
    return {
      id: t.id, what: t.what, done: t.done, status: t.status, notes: t.notes || "",
      block: t.block, start: fmtRange(t), late: isLate(t), launch: !!t.launch, milestone: !!t.milestone, issue: !!t.issue,
      est: t.est > 0 ? fmtHours(t.est) : "",
      steps: (t.steps || []).map(function (s) { return { text: s.text, done: !!s.done }; })
    };
  });
}
function questBurnTasksOrdered(p) {
  var ts = live(state.tasks).filter(function (t) { return t.questId === p.id; });
  return ts.slice().sort(function (a, b) {
    var aDone = a.status === "Unpursued" ? 2 : isClosed(a) ? 1 : 0, bDone = b.status === "Unpursued" ? 2 : isClosed(b) ? 1 : 0;
    return aDone - bDone || (a.block || 99) - (b.block || 99);
  });
}
function fmtRange(t) { return t.block === 0 ? "Backlog" : fmt(taskStart(t)) + " to " + fmt(taskEnd(t)); }
// Every issue, dated or not, with its status and notes. They print only when the export asks for them,
// and never in Tasks.
function snapshotIssues(p) {
  return questBurnTasksOrdered(p).filter(function (t) { return t.issue; }).map(function (t) {
    return { what: t.what, status: t.status, notes: t.notes || "", launch: !!t.launch, start: t.block === 0 ? "" : fmtRange(t), late: isLate(t) };
  });
}
// True when this quest, or a linked quest the export would include, has an issue.
export function exportHasIssues(p) {
  return flattenSections(buildExportTree(p, null, true)).some(function (n) { return n.issues.length > 0; });
}

// Precomputed chart data for one quest: burndown points with baked tooltip text, and timeline lanes. Milestones use two coordinate systems: date labels for the burndown, percent-of-range in each lane.
function snapshotCharts(p) {
  var bd = questBurn(p);
  if (!bd) return null;
  var burndownMilestones = milestoneTasks(p.id).map(function (t) { return { text: t.what, date: fmtY(taskEnd(t)), ms: taskEnd(t) }; });
  var sc = scopeSteps(bd.cps, p.hist, bd.total);
  var points = bd.cps.map(function (ms, i) {
    return { date: fmtY(ms), planned: bd.planned[i], actual: bd.actual[i], scope: bd.scope[i], tip: chartTip(bd, i, ms) };
  });
  var lanes = snapshotLanes(p, bd);
  return {
    total: bd.total,
    cps: bd.cps, scopeSteps: sc.steps, scopeEnd: sc.end,
    points: points,
    milestones: burndownMilestones,
    lanes: lanes.lanes, laneMilestones: lanes.milestones, rangeStart: lanes.rangeStart, rangeEnd: lanes.rangeEnd, today: fmtY(TODAY)
  };
}
function exportNameList(ts) {
  var names = ts.slice(0, 6).map(function (t) { return t.what; });
  return names.join(", ") + (ts.length > 6 ? ", and " + (ts.length - 6) + " more" : "");
}
function chartTip(bd, i, ms) {
  var cps = bd.cps, span = bd.stepDays * 86400000;
  var days = bd.stepDays, unit = days === 1 ? "day" : days === 7 ? "week" : "period";
  var lines = [(days === 1 ? "" : days === 7 ? "Week of " : "From ") + fmtY(ms), "Planned: " + bd.planned[i] + " remaining"];
  if (bd.actual[i] !== null) lines.push("Actual: " + bd.actual[i] + " remaining" + (bd.scope[i] !== null ? " of " + bd.scope[i] + " in scope" : ""));
  var prev = null;
  for (var j = i - 1; j >= 0 && prev === null; j--) if (bd.scope[j] !== null) prev = bd.scope[j];
  if (bd.scope[i] !== null && prev !== null && bd.scope[i] !== prev) lines.push(bd.scope[i] > prev ? "Scope grew from " + prev + " to " + bd.scope[i] : "Scope fell from " + prev + " to " + bd.scope[i]);
  var fin = bd.tasks.filter(function (t) { var e = taskEnd(t); return e <= ms && (i === 0 || e > cps[i - 1]); });
  if (fin.length) lines.push("Finishing: " + exportNameList(fin));
  var done = bd.tasks.filter(function (t) { if (!t.doneAt) return false; var d = parseISO(t.doneAt); return d >= ms && d < ms + span; });
  if (done.length) lines.push((days === 1 ? "Completed that day: " : "Completed this " + unit + ": ") + exportNameList(done));
  return lines.join("\n");
}
// One lane per scheduled task, as percentages of the lane's date range, so the export draws numbers directly. Each lane also carries a pale "blk" band for the task's block(s), matching questRangeBlock() in app/chart.js.
function snapshotLanes(p, bd) {
  var ts = questBurnTasks(p).slice().sort(function (a, b) { return taskStart(a) - taskStart(b); });
  var mss = milestoneTasks(p.id).map(function (t) { return { text: t.what, ms: taskEnd(t) }; });
  if (!ts.length) return { lanes: [], milestones: [], rangeStart: null, rangeEnd: null };
  var first = Infinity, last = -Infinity;
  ts.forEach(function (t) {
    var a = taskStart(t), b = taskEnd(t);
    var sb = t.start ? blockForDate(p.id, a) : null;
    var bandA = blockStartFor(p.id, Math.min(sb === null ? t.block : sb, t.block)), bandB = blockEndFor(p.id, t.block);
    if (bandA < first) first = bandA;
    if (a < first) first = a;
    if (bandB > last) last = bandB;
    if (b > last) last = b;
  });
  mss.forEach(function (m) { if (m.ms < first) first = m.ms; if (m.ms > last) last = m.ms; });
  if (TODAY > last) last = TODAY;
  var span = Math.max(1, last - first);
  function pct(ms) { return Math.max(0, Math.min(100, 100 * (ms - first) / span)); }
  var lanes = ts.map(function (t) {
    var a = taskStart(t), b = taskEnd(t);
    var sb = t.start ? blockForDate(p.id, a) : null;
    var bandA = blockStartFor(p.id, Math.min(sb === null ? t.block : sb, t.block)), bandB = blockEndFor(p.id, t.block);
    return {
      name: t.what, dates: fmt(a) + " to " + fmt(b),
      blkLeft: pct(bandA), blkWidth: Math.max(0.6, pct(bandB) - pct(bandA)),
      left: pct(a), width: Math.max(0.6, pct(b) - pct(a)), status: t.status === "Completed" ? "done" : t.status === "In progress" ? "work" : "new"
    };
  });
  var milestones = mss.map(function (m) { return { text: m.text, date: fmtY(m.ms), left: pct(m.ms) }; });
  return { lanes: lanes, milestones: milestones, rangeStart: first, rangeEnd: last };
}

// Walks a quest and its Active/Complete linked quests, recursively, with a
// cycle guard. Candidate and vaulted linked quests are skipped entirely.
function buildExportTree(p, seen, withIssues) {
  seen = seen || {};
  seen[p.id] = true;
  var node = {
    id: p.id, name: p.name, status: p.status, notes: p.notes || "",
    meta: questMetaLine(p), tasks: snapshotTasks(p), issues: withIssues ? snapshotIssues(p) : [], charts: snapshotCharts(p),
    links: [], estimate: estimateLine(p)
  };
  linkedQuests(p).forEach(function (lp) {
    // A vaulted quest keeps its live status field (e.g. still "active"),
    // so being in the Vault is a separate check from status -- both exclude it.
    if (lp.vault || (lp.status !== "active" && lp.status !== "complete")) return;
    if (seen[lp.id]) { node.links.push({ id: lp.id, name: lp.name, cycle: true }); return; }
    var child = buildExportTree(lp, seen, withIssues);
    node.links.push({ id: lp.id, name: lp.name, cycle: false, node: child });
  });
  return node;
}
function questMetaLine(p) {
  var eff = pset(p.id);
  var parts = ["Started " + (eff.start || "unset")];
  if (p.due) parts.push("due " + fmt(parseISO(p.due)));
  parts.push(wl(guildOf(p)) + " length " + eff.days + " days");
  return parts.join(", ") + ".";
}
function estimateLine(p) {
  var est = questEstimate(p);
  return est.total > 0 ? "Est. " + fmtHoursLong(est.left) + " remaining" : "";
}

// Flattens the tree into a list of sections in table-of-contents order (the
// root first, then each link depth-first), skipping cycle placeholders.
function flattenSections(node, out) {
  out = out || [];
  out.push(node);
  node.links.forEach(function (l) { if (!l.cycle && l.node) flattenSections(l.node, out); });
  return out;
}

// Resolves a field set to null when every value is blank, so a caller can
// tell "nothing filled in" apart from "filled in but empty" with one check.
function filledOrNull(fields) {
  return fields && Object.keys(fields).some(function (k) { return fields[k]; }) ? fields : null;
}

// Which letterhead sides have anything to print for this quest: "Prepared by" (Options contact info or a brandmark) and "Prepared for" (the Quest giver).
export function exportSides(p) {
  var cl = p.client;
  return {
    by: !!(filledOrNull(callingCard(guildOf(p))) || state.settings.brandmark),
    forWhom: !!filledOrNull({ org: cl.org, poc: cl.poc, phone: cl.phone, email: cl.email, address: cl.address, website: cl.website })
  };
}

// opts.preparedBy and opts.preparedFor (both default true) leave a letterhead side out when false.
// opts.issues (default false) adds each quest's issues that have no due date.
export function buildExportSnapshot(p, opts) {
  var includeBy = !opts || opts.preparedBy !== false, includeFor = !opts || opts.preparedFor !== false;
  var tree = buildExportTree(p, null, !!opts && opts.issues === true);
  var sections = flattenSections(tree);
  var contact = includeBy ? filledOrNull(callingCard(guildOf(p))) : null;
  // coin/per (the pay rate) never print on the export -- excluded here so they
  // can't make filledOrNull treat an otherwise-empty Quest giver as filled in.
  var client = !includeFor ? null : filledOrNull({ org: p.client.org, poc: p.client.poc, phone: p.client.phone, email: p.client.email, address: p.client.address, website: p.client.website });
  return { exportedAt: fmtY(TODAY), root: tree, sections: sections, contact: contact, client: client, brandmark: includeBy ? (state.settings.brandmark || "") : "" };
}

export var EXPORT_TEST_HOOKS = { buildExportTree: buildExportTree, flattenSections: flattenSections };

/* ---- standalone document ---- */
// Everything below builds the downloadable HTML string from the plain
// snapshot object alone -- no live-state access.

function escHtml(s) {
  return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; });
}
function escAttr(s) { return escHtml(s); }

function sectionId(id) { return "proj-" + id; }

function renderTocEntry(node) {
  var li = '<li><a href="#' + sectionId(node.id) + '">' + escHtml(node.name) + "</a>";
  var kids = node.links.filter(function (l) { return !l.cycle && l.node; });
  if (kids.length) li += "<ul>" + kids.map(function (l) { return renderTocEntry(l.node); }).join("") + "</ul>";
  li += "</li>";
  return li;
}

function renderTasks(node) {
  if (!node.tasks.length) return '<p class="hint">No tasks.</p>';
  var rows = node.tasks.map(function (t) {
    var cls = t.status === "Completed" ? " done" : "";
    var html = '<li class="etask' + cls + '">';
    if (t.block !== 0) html += '<div class="el1">' + escHtml(t.start) + "</div>";
    html += '<div class="el2">' + (t.launch ? '<span class="chip launchcrit" style="margin-right:8px">Launch critical</span>' : "") + (t.milestone ? '<span class="chip milestonechip" style="margin-right:8px">Milestone</span>' : "") + (t.issue ? '<span class="chip issuechip" style="margin-right:8px">Issue</span>' : "") + escHtml(t.what) + "</div>";
    if (t.est) html += '<div class="el3"><span>Est ' + escHtml(t.est) + "</span></div>";
    if (t.done) html += '<p class="edone">Done when: ' + escHtml(t.done) + "</p>";
    if (t.steps.length) {
      html += '<ul class="esteps">' + t.steps.map(function (s) { return '<li class="' + (s.done ? "done" : "") + '">' + escHtml(s.text) + "</li>"; }).join("") + "</ul>";
    }
    if (t.notes) html += '<p class="enotes">' + escHtml(t.notes) + "</p>";
    html += "</li>";
    return html;
  });
  return '<ul class="etasklist">' + rows.join("") + "</ul>";
}

function renderIssues(node) {
  var rows = node.issues.map(function (t) {
    return '<li class="etask' + (t.status === "Completed" || t.status === "Unpursued" ? " done" : "") + '">' + (t.start ? '<div class="el1">' + escHtml(t.start) + "</div>" : "") +
      '<div class="el2">' + (t.launch ? '<span class="chip launchcrit" style="margin-right:8px">Launch critical</span>' : "") + escHtml(t.what) + '</div><div class="el3"><span>' + escHtml(t.status) + "</span></div>" +
      (t.notes ? '<p class="enotes">' + escHtml(t.notes) + "</p>" : "") + "</li>";
  });
  return '<ul class="etasklist">' + rows.join("") + "</ul>";
}

function renderLinks(node) {
  var real = node.links.filter(function (l) { return !l.cycle; });
  var cycles = node.links.filter(function (l) { return l.cycle; });
  var items = real.map(function (l) { return '<li><a href="#' + sectionId(l.id) + '">' + escHtml(l.name) + "</a></li>"; })
    .concat(cycles.map(function (l) { return '<li><a href="#' + sectionId(l.id) + '">' + escHtml(l.name) + "</a> (already shown above)</li>"; }));
  return '<ul class="list">' + items.join("") + "</ul>";
}

// One burndown + timeline, as a <div data-chart="..."> the runtime script
// fills in client-side from the embedded JSON.
function renderCharts(node) {
  if (!node.charts) return '<p class="hint">Nothing is scheduled yet.</p>';
  var id = sectionId(node.id);
  var html = '<div class="echarts" data-chart="' + escAttr(id) + '">';
  if (node.charts.lanes.length) {
    html += '<h3 class="efirst">Timeline</h3><div class="echartbox"><div class="etimeline" id="' + id + '-tl">' + bakedChart(exportDrawTimeline, node.charts) + '</div></div>';
  }
  html += '<h3' + (node.charts.lanes.length ? "" : ' class="efirst"') + '>Burndown</h3>';
  html += '<div class="echartbox"><div id="' + id + '-burn">' + bakedChart(exportDrawBurn, node.charts) + '</div><div class="elegend"><span><i class="p"></i>Ideal</span><span><i></i>Actual</span><span><i class="s"></i>Scope</span></div></div>';
  html += '<p class="hint">' + node.charts.total + " tasks total.</p>";
  html += "</div>";
  return html;
}

// Every linked quest gets its own full, flat section, so headings use one
// fixed level throughout rather than growing with link depth.
function renderSection(node) {
  var html = '<section class="esection" id="' + sectionId(node.id) + '">';
  html += "<h2>" + escHtml(node.name) + (node.status === "complete" ? ' <span class="chip questcomplete">Complete</span>' : "") + "</h2>";
  html += '<p class="hint">' + escHtml(node.meta) + (node.estimate ? " " + escHtml(node.estimate) : "") + "</p>";
  html += '<div class="esplit">';
  html += '<div class="emain">';
  html += '<h3 class="efirst">Tasks</h3>';
  html += renderTasks(node);
  if (node.issues.length) html += "<h3>Issues</h3>" + renderIssues(node);
  if (node.notes) html += "<h3>Notes</h3>" + '<p class="enotes">' + escHtml(node.notes).replace(/\n/g, "<br>") + "</p>";
  if (node.links.length) html += "<h3>Quest links</h3>" + renderLinks(node);
  html += "</div>";
  html += '<div class="easide">' + renderCharts(node) + "</div>";
  html += "</div></section>";
  return html;
}

var EXPORT_CSS = "\
:root { --parch-fill:#FCF1D6; --parch-edge:#CEB782; --parch-ink:#2F5D8A; --parch-red:#C62F2F; --parch-white:#FFFFFF; --bg:#F5EFDC; --surface:#FAF6E6; --ink:#1A2733; --muted:#566772; --line:#D3DAD5; --planned:#2F5D8A; --burn:#C62F2F; --scope:#FFAC1C; --est:#C5D1DC; --chip-idle:#F4ECD8; --chip-work:#F6E3C4; --chip-done:#CFE6D5; --chip-new:#D0DBE5; --chip-ink:#1A2733; --late:#A8261C; --late-bg:#F8DDD9; --milestone:#694C80; --milestone-bg:#E8DFF1; --badge-attention:#4F3416; --badge-attention-bg:#DDC3A5; --badge-priority:#4A2E00; --badge-priority-bg:#F8C15A; --badge-active:#6B4A0F; --badge-active-bg:#F6E3C4; --bar-active:#C99A3E; --badge-pending:#34475A; --badge-pending-bg:#D0DBE5; --bar-pending:#7E97AD; --badge-done:#315C3C; --badge-done-bg:#CFE6D5; --bar-done:#74AD85; --badge-neutral:#47433E; --badge-neutral-bg:#D4D1CD; --badge-info:#275568; --badge-info-bg:#CFE3EC; }\
@media (prefers-color-scheme: dark) { :root { --bg:#1C1814; --surface:#26211C; --ink:#EDE6DA; --muted:#B3A898; --line:#3B332B; --planned:#86B4E0; --burn:#E5534B; --scope:#FFAC1C; --est:#34506B; --chip-idle:#302A23; --chip-work:#4A3B22; --chip-done:#21402C; --chip-new:#2A4560; --chip-ink:#EDE6DA; --late:#F2A29B; --late-bg:#4A2723; --milestone:#D0B6E1; --milestone-bg:#382D43; --badge-attention:#E8C6A6; --badge-attention-bg:#4D3428; --badge-priority:#FFCB80; --badge-priority-bg:#6E4410; --badge-active:#F0D49A; --badge-active-bg:#4A3B22; --bar-active:#A98232; --badge-pending:#D5DEE6; --badge-pending-bg:#3A4754; --bar-pending:#6A8BAA; --badge-done:#B5DDBF; --badge-done-bg:#21402C; --bar-done:#4E9A68; --badge-neutral:#D8D4CF; --badge-neutral-bg:#403C38; --badge-info:#C8DFE9; --badge-info-bg:#2F4E5C; } }\
* { box-sizing: border-box; }\
body { margin: 0; padding: 24px; background: var(--bg); color: var(--ink); font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; line-height: 1.4; }\
.ewrap { max-width: 1100px; margin: 0 auto; }\
.ebrand { display: flex; align-items: center; gap: 8px; margin-bottom: 32px; }\
.ebrand svg { width: 28px; height: 28px; flex: none; }\
.ebrand span { font-family: 'IM Fell English SC', Georgia, 'Times New Roman', serif; font-weight: 400; font-size: 1.1rem; }\
.eletterhead { display: flex; gap: 32px; flex-wrap: wrap; align-items: flex-start; color: var(--muted); font-size: .9rem; line-height: 1.5; }\
.ecol { min-width: 180px; margin-bottom: 18px; }\
.ecol a { color: var(--planned); text-decoration: none; }\
.ecol a:hover { text-decoration: underline; }\
.ebrandmark { display: block; max-width: 160px; max-height: 80px; margin-bottom: 6px; }\
.echead { color: var(--ink); font-weight: 600; font-size: .75rem; text-transform: uppercase; letter-spacing: .04em; margin-bottom: 4px; }\
.econtactname { color: var(--ink); font-weight: 600; }\
.econtactaddr { white-space: pre-line; }\
h1, h2, h3, h4, h5 { font-weight: 700; margin-top: 0; }\
h3 { margin-top: 26px; }\
.ehint { color: var(--muted); }\
.etoc { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 14px 18px; margin: 18px 0; }\
.etoc ul { margin: 4px 0 4px 18px; padding: 0; }\
.etoc a { color: var(--planned); }\
.esection { border-top: 1px solid var(--line); padding-top: 22px; margin-top: 22px; }\
.esplit { display: grid; grid-template-columns: 1fr; gap: 20px; }\
@media (min-width: 900px) { .esplit { grid-template-columns: 1.1fr 1fr; align-items: start; } }\
.efirst { margin-top: 0; }\
.hint { color: var(--muted); font-size: .92rem; }\
.chip { display: inline-block; padding: 2px 10px; border-radius: 5px; background: var(--badge-neutral-bg); color: var(--badge-neutral); font-size: .8rem; font-weight: 600; }\
.chip[data-v='Not started'] { background: var(--badge-pending-bg); color: var(--badge-pending); }\
.chip[data-v='In progress'] { background: var(--badge-active-bg); color: var(--badge-active); }\
.chip[data-v='Completed'], .chip.questcomplete { background: var(--badge-done-bg); color: var(--badge-done); }\
.chip.launchcrit { background: var(--badge-priority-bg); color: var(--badge-priority); }\
.chip.backlog { background: var(--badge-neutral-bg); color: var(--badge-neutral); }\
.chip.milestonechip { background: var(--milestone-bg); color: var(--milestone); }\
.chip.issuechip { background: var(--badge-attention-bg); color: var(--badge-attention); }\
.chip.ereadonly { background: var(--muted); color: var(--surface); vertical-align: middle; font-size: .7rem; margin-left: 8px; }\
.badge { display: inline-block; padding: 2px 8px; border-radius: 5px; background: var(--late-bg); color: var(--late); font-size: .8rem; font-weight: 600; }\
.etasklist, .list { list-style: none; margin: 8px 0; padding: 0; }\
.etask { border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; margin-bottom: 8px; background: var(--surface); }\
.etask.done { opacity: .7; }\
.el1 { font-size: .85rem; color: var(--muted); }\
.el2 { font-weight: 600; margin: 2px 0; }\
.el3 { display: flex; gap: 10px; align-items: center; font-size: .85rem; color: var(--muted); }\
.esteps { list-style: none; margin: 8px 0 0; padding: 0 0 0 4px; font-size: .9rem; }\
.esteps li { padding: 2px 0; }\
.esteps li.done { color: var(--muted); text-decoration: line-through; }\
.enotes { white-space: pre-line; }\
.edone { color: var(--muted); font-size: .9rem; margin: 6px 0 0; }\
.list a, .etoc a, .list { color: inherit; }\
.list li { padding: 4px 0; }\
.list a { color: var(--planned); }\
.echartbox { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 12px; margin-top: 8px; position: relative; }\
svg.echart { display: block; width: 100%; height: auto; }\
.echart .grid { stroke: var(--line); stroke-width: 1; }\
.echart .axis { fill: var(--muted); font-size: 11px; }\
.echart .planned { fill: none; stroke: var(--planned); stroke-width: 2.5; stroke-dasharray: 7 5; }\
.echart .actual { fill: none; stroke: var(--burn); stroke-width: 3; }\
.echart .scope { fill: none; stroke: var(--scope); stroke-width: 2; }\
.echart .dot { fill: var(--burn); stroke: var(--surface); stroke-width: 2; }\
.echart .hit { fill: transparent; cursor: pointer; }\
.echart .guide { stroke: var(--muted); stroke-width: 1; stroke-dasharray: 3 3; pointer-events: none; }\
.echart .mark { fill: var(--milestone-bg); stroke: var(--milestone); stroke-width: 2; stroke-linejoin: round; }\
.echarttip { position: absolute; z-index: 3; max-width: 280px; padding: 8px 10px; background: var(--surface); color: var(--ink); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 4px 14px rgba(0,0,0,.18); font-size: .85rem; line-height: 1.35; white-space: pre-line; pointer-events: none; }\
.echarttip[hidden] { display: none; }\
.etimeline .emonths { position: relative; height: 20px; border-bottom: 1px solid var(--line); font-size: .72rem; color: var(--muted); }\
.etimeline .elane { margin-top: 10px; }\
.etimeline .elname { font-size: .85rem; font-weight: 600; }\
.etimeline .elname span { font-weight: 400; color: var(--muted); margin-left: 6px; }\
.etimeline .etrack { position: relative; height: 20px; margin-top: 4px; background: var(--chip-idle); border-radius: 4px; }\
.etimeline .eblk { position: absolute; top: 0; bottom: 0; border-radius: 4px; background: color-mix(in srgb, var(--muted) 24%, transparent); }\
.etimeline .ebar { position: absolute; top: 2px; bottom: 2px; min-width: 6px; border-radius: 4px; background: var(--planned); }\
.etimeline .ebar.new { background: var(--bar-pending); }\
.etimeline .ebar.work { background: var(--bar-active); }\
.etimeline .ebar.done { background: var(--bar-done); }\
.etimeline .ebar.new, .etimeline .ebar.work, .etimeline .ebar.done { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--chip-ink) 28%, transparent); }\
.etimeline .ems { position: absolute; top: 4px; width: 12px; height: 12px; background: var(--milestone-bg); border: 2px solid var(--milestone); box-sizing: border-box; transform: translateX(-6px) rotate(45deg); border-radius: 2px; }\
.etimeline .ems::after { content: ''; position: absolute; inset: -6px; }\
.elegend { display: flex; flex-wrap: wrap; gap: 16px; padding: 6px 4px 10px; font-size: .88rem; color: var(--muted); }\
.elegend span { display: inline-flex; align-items: center; gap: 8px; }\
.elegend i { display: inline-block; width: 24px; height: 0; border-top: 3px solid var(--burn); }\
.elegend i.p { border-top: 3px dashed var(--planned); }\
.elegend i.s { border-top: 2px solid var(--scope); }\
.efoot { margin-top: 30px; padding-top: 14px; border-top: 1px solid var(--line); color: var(--muted); font-size: .85rem; }\
";

// Copied by source text in runtimeSource(), so these chart functions cannot use anything outside themselves.
function exportSvgEl(t, a) {
  var e = document.createElementNS("http://www.w3.org/2000/svg", t);
  for (var k in a) e.setAttribute(k, a[k]);
  return e;
}
function exportDrawBurn(host, cfg, interactive) {
  var cps = cfg.points, n = cps.length, pl = cps.map(function (p) { return p.planned; }), acts = cps.map(function (p) { return p.actual; });
  var ymax = Math.max(cfg.total, 1); acts.forEach(function (a) { if (a !== null && a > ymax) ymax = a; }); (cfg.scopeSteps || []).forEach(function (s) { if (s.v > ymax) ymax = s.v; });
  var tick = Math.max(1, Math.ceil(ymax / 8));
  var W = 960, H = 320, L = 40, R = 18, T = 16, B = 44;
  var svg = exportSvgEl("svg", { "class": "echart", viewBox: "0 0 " + W + " " + H, role: "group", tabindex: "0", "aria-label": "Burndown chart. Use the left and right arrow keys to move between points." });
  function x(i) { return L + (W - L - R) * i / (n - 1); }
  function y(v) { return T + (H - T - B) * (1 - v / ymax); }
  for (var v = 0; v <= ymax; v += tick) {
    svg.appendChild(exportSvgEl("line", { "class": "grid", x1: L, x2: W - R, y1: y(v), y2: y(v) }));
    var tx = exportSvgEl("text", { "class": "axis", x: L - 10, y: y(v) + 4, "text-anchor": "end" }); tx.textContent = String(v); svg.appendChild(tx);
  }
  var every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((W - L - R) / 70))));
  cps.forEach(function (p, i) {
    if (i % every === 0 || i === n - 1) {
      var tx = exportSvgEl("text", { "class": "axis", x: x(i), y: H - 16, "text-anchor": i === n - 1 ? "end" : "middle" }); tx.textContent = p.date; svg.appendChild(tx);
    }
  });
  svg.appendChild(exportSvgEl("polyline", { "class": "planned", points: pl.map(function (p, i) { return x(i) + "," + y(p); }).join(" ") }));
  var seg = []; function flush() { if (seg.length > 1) svg.appendChild(exportSvgEl("polyline", { "class": "actual", points: seg.join(" ") })); seg = []; }
  acts.forEach(function (a, i) { if (a === null) { flush(); return; } seg.push(x(i) + "," + y(a)); }); flush();
  acts.forEach(function (a, i) { if (a !== null) svg.appendChild(exportSvgEl("circle", { "class": "dot", cx: x(i), cy: y(a), r: 5.5 })); });
  var ss = cfg.scopeSteps, c0 = cfg.cps[0], cN = cfg.cps[n - 1];
  function px(ms) { return L + (W - L - R) * Math.max(0, Math.min(1, (ms - c0) / (cN - c0))); }
  if (ss && (ss.length > 1 || (ss.length === 1 && cfg.scopeEnd > ss[0].ms))) {
    var sp = [], pv = null, pms = null, ramp = (cN - c0) / (n - 1);
    ss.forEach(function (st) { if (pv !== null) sp.push(px(Math.max(pms, st.ms - ramp)) + "," + y(pv)); sp.push(px(st.ms) + "," + y(st.v)); pv = st.v; pms = st.ms; });
    sp.push(px(cfg.scopeEnd) + "," + y(pv)); svg.appendChild(exportSvgEl("polyline", { "class": "scope", points: sp.join(" ") }));
  }
  var guide = exportSvgEl("line", { "class": "guide", x1: 0, x2: 0, y1: T, y2: H - B }); guide.style.display = "none";
  var stops = [];
  if (interactive) svg.appendChild(guide);
  cps.forEach(function (p, i) {
    if (!interactive) return;
    var x0 = i === 0 ? L : (x(i - 1) + x(i)) / 2, x1 = i === n - 1 ? W - R : (x(i) + x(i + 1)) / 2;
    var hit = exportSvgEl("rect", { "class": "hit", x: x0, y: T, width: Math.max(1, x1 - x0), height: H - B - T }); svg.appendChild(hit);
    var ys = [y(p.planned)]; if (p.actual !== null) ys.push(y(p.actual));
    stops.push({ x: x(i), y: Math.min.apply(null, ys), text: p.tip, el: hit, i: i, order: 0 });
  });
  (cfg.milestones || []).forEach(function (m) {
    if (m.ms < c0 || m.ms > cN) return;
    var cx = px(m.ms), cy = y(0), r = 6;
    svg.appendChild(exportSvgEl("polygon", { "class": "mark", points: cx + "," + (cy - r) + " " + (cx + r) + "," + cy + " " + cx + "," + (cy + r) + " " + (cx - r) + "," + cy }));
    if (!interactive) return;
    var mh = exportSvgEl("circle", { "class": "hit", cx: cx, cy: cy, r: 11 }); svg.appendChild(mh);
    stops.push({ x: cx, y: cy, text: m.text + ", " + m.date, el: mh, i: -1, order: 1 });
  });
  if (!interactive) { host.appendChild(svg); return; }
  stops.sort(function (p, q) { return p.x - q.x || p.order - q.order; });
  var tip = document.createElement("div"); tip.className = "echarttip"; tip.setAttribute("role", "status"); tip.setAttribute("aria-live", "polite"); tip.hidden = true;
  host.appendChild(svg); host.appendChild(tip);
  var cur = -1, pinned = false;
  function hide() { cur = -1; tip.hidden = true; guide.style.display = "none"; }
  function show(k) {
    cur = k; var s = stops[k]; tip.textContent = s.text; tip.hidden = false; guide.setAttribute("x1", s.x); guide.setAttribute("x2", s.x); guide.style.display = "";
    var r = svg.getBoundingClientRect(), hr = host.getBoundingClientRect(), sc = r.width / W;
    var tx = (r.left - hr.left) + s.x * sc, ty = (r.top - hr.top) + s.y * sc, w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(0, Math.min(tx - w / 2, hr.width - w)) + "px"; tip.style.top = (ty - h - 12 < 0 ? ty + 14 : ty - h - 12) + "px";
  }
  function startStop() { var best = 0; stops.forEach(function (s, k) { if (s.i >= 0 && acts[s.i] !== null) best = k; }); return best; }
  stops.forEach(function (s, k) {
    s.el.addEventListener("mouseenter", function () { show(k); });
    s.el.addEventListener("mouseleave", function () { if (!pinned) hide(); });
    s.el.addEventListener("click", function () { pinned = true; show(k); });
  });
  svg.addEventListener("focus", function () { pinned = true; if (cur < 0) show(startStop()); });
  svg.addEventListener("blur", function () { pinned = false; hide(); });
  svg.addEventListener("pointerdown", function () { svg.classList.add("nofocusring"); });
  svg.addEventListener("keydown", function (e) {
    svg.classList.remove("nofocusring"); var nk = cur;
    if (e.key === "ArrowRight") nk = cur < 0 ? 0 : Math.min(stops.length - 1, cur + 1);
    else if (e.key === "ArrowLeft") nk = cur < 0 ? stops.length - 1 : Math.max(0, cur - 1);
    else if (e.key === "Home") nk = 0;
    else if (e.key === "End") nk = stops.length - 1;
    else if (e.key === "Escape") { if (cur >= 0) { e.preventDefault(); e.stopPropagation(); pinned = false; hide(); } return; }
    else return;
    e.preventDefault(); pinned = true; show(nk);
  });
}
function exportDrawTimeline(host, charts) {
  if (!charts.lanes.length) return;
  var wrap = document.createElement("div"); wrap.className = "etimeline";
  charts.lanes.forEach(function (ln) {
    var lane = document.createElement("div"); lane.className = "elane";
    var nm = document.createElement("div"); nm.className = "elname"; nm.textContent = ln.name;
    var sp = document.createElement("span"); sp.textContent = ln.dates; nm.appendChild(sp); lane.appendChild(nm);
    var tr = document.createElement("div"); tr.className = "etrack";
    var blk = document.createElement("div"); blk.className = "eblk"; blk.style.left = ln.blkLeft + "%"; blk.style.width = ln.blkWidth + "%"; tr.appendChild(blk);
    var bar = document.createElement("div"); bar.className = "ebar " + ln.status; bar.style.left = ln.left + "%"; bar.style.width = ln.width + "%"; tr.appendChild(bar);
    lane.appendChild(tr); wrap.appendChild(lane);
  });
  if (charts.laneMilestones && charts.laneMilestones.length) {
    var msl = document.createElement("div"); msl.className = "elane"; var mnm = document.createElement("div"); mnm.className = "elname"; mnm.textContent = "Milestones"; msl.appendChild(mnm); var msr = document.createElement("div"); msr.className = "etrack";
    charts.laneMilestones.forEach(function (m) {
      var d = document.createElement("span"); d.className = "ems"; d.style.left = m.left + "%"; d.title = m.text + ", " + m.date; d.setAttribute("aria-label", m.text + ", " + m.date); msr.appendChild(d);
    });
    msl.appendChild(msr); wrap.appendChild(msl);
  }
  host.appendChild(wrap);
}
function runtimeSource(fn) {
  return fn.toString().replace(/exportSvgEl/g, "svgEl").replace(/exportDrawBurn/g, "drawBurn").replace(/exportDrawTimeline/g, "drawTimeline");
}
// Runs inside the exported file: redraws every chart with its tooltips, replacing the baked-in static copy.
var RUNTIME_JS = "(function(){" + runtimeSource(exportSvgEl) + runtimeSource(exportDrawBurn) + runtimeSource(exportDrawTimeline) + "\
document.querySelectorAll('[data-chart]').forEach(function(host){\
var id=host.getAttribute('data-chart');\
var charts=(window.__sqExport.charts||{})[id];\
if(!charts)return;\
var tlHost=document.getElementById(id+'-tl');if(tlHost){tlHost.innerHTML='';drawTimeline(tlHost,charts);}\
var burnHost=document.getElementById(id+'-burn');if(burnHost){burnHost.innerHTML='';drawBurn(burnHost,charts,true);}\
});\
})();\
";
// The static markup baked into the file before its script runs.
function bakedChart(draw, charts) {
  var tmp = document.createElement("div");
  draw(tmp, charts, false);
  return tmp.innerHTML;
}

// The real icon's path data (assets/sidequest-icon.svg), not invented
// geometry, using the export's CSS tokens so it follows light/dark mode.
var EXPORT_BRAND = '<div class="ebrand"><svg viewBox="0 0 512 512" aria-hidden="true" focusable="false"><defs><clipPath id="eLogoClip"><path d="M510,375.47h-17.92l12.24,12.23-1.29,8.05,6.97.2v3.49c0,61.62-49.75,111.56-111.12,111.56H113.12c-61.38,0-111.12-49.94-111.12-111.56V112.56C2,50.94,51.75,1,113.12,1h285.75c61.38,0,111.12,49.94,111.12,111.56v262.91Z"/></clipPath></defs><path d="M511,157.87l-34.74,1.7,34.74,2.09v39.89l-5.92,3.66,5.92,2.88v168.36h-16.55s10.93,10.91,10.93,10.91l-1.19,7.42,6.8.21v4.43c0,59.09-45.94,107.44-104.05,111.29l-1.91-12.6-.88,12.86c-1.97.11-2.72,0-4.72,0h-13.11l-5.63-31.05-4.94,31.05H112.56c-20.57,0-39.84-5.57-56.39-15.29l-3.42-5.65-8.06-2.08c-1.8-1.36-3.57-2.81-5.28-4.29l5.07-6.53-8.63,3.31c-.86-.82-1.7-1.64-2.54-2.49l3.28-5.9-7.88.96c-2.19-2.48-4.27-5.07-6.23-7.75l.38-6.44-6.46-2.82c-9.79-16.58-15.41-35.93-15.41-56.58v-31.9l27.77-2.42-27.77-2.93v-202.76l7.57-2.83-7.57-4.02v-40c0-29.26,11.28-55.9,29.7-75.8l13.35,13.47-9.28-17.65C54.87,13.07,82.31,1.02,112.56,1.02h98.27l2.46,22.06,1.78-12.97,1.4,4.13,2.1-13.22h124.8l1.28,5.98,4.32-1.33,2.54,11.06,4.01-12.78,5.23,5.28,4.5-3.82h7.63l2.54,5.98,4.27-10.36h19.74c61.62,0,111.56,49.94,111.56,111.55v45.3Z" fill="var(--parch-fill)" stroke="var(--parch-edge)" stroke-width="2" stroke-miterlimit="10"/><g opacity=".65"><g clip-path="url(#eLogoClip)"><path d="M115.88-30.43l30.33,154.2" fill="none" stroke="var(--parch-ink)" stroke-width="28" stroke-linecap="round" stroke-linejoin="round"/><path d="M102.47,177.65l-23.25,4.57c-36.81,7.24-51.6,29.27-44.36,66.08l28.7,145.94" fill="none" stroke="var(--parch-ink)" stroke-width="28" stroke-linecap="round" stroke-linejoin="round"/><path d="M207.09,157.08l52.31-10.29c34.87-6.86,55.74,7.15,62.6,42.02l9.64,49.01" fill="none" stroke="var(--parch-ink)" stroke-width="28" stroke-linecap="round" stroke-linejoin="round"/><path d="M295.51,299.68l-23.25,4.57c-25.19,4.95-35.3,20.02-30.35,45.21l19.38,98.53" fill="none" stroke="var(--parch-ink)" stroke-width="28" stroke-linecap="round" stroke-linejoin="round"/><path d="M388.51,281.39l29.06-5.72c32.94-6.48,52.64,6.75,59.12,39.69l4,20.34" fill="none" stroke="var(--parch-ink)" stroke-width="28" stroke-linecap="round" stroke-linejoin="round"/><circle cx="154.78" cy="167.37" r="53.31" fill="var(--parch-white)" stroke="var(--parch-ink)" stroke-width="16"/><circle cx="342.01" cy="290.53" r="47.39" fill="var(--parch-white)" stroke="var(--parch-ink)" stroke-width="16"/><rect x="31.22" y="387.08" width="77.01" height="77.01" rx="8" ry="8" transform="translate(-80.82 21.45) rotate(-11.13)" fill="var(--parch-ink)"/><rect x="227.98" y="435.92" width="77.01" height="77.01" rx="8" ry="8" transform="translate(-86.54 60.34) rotate(-11.13)" fill="var(--parch-ink)"/><rect x="432.89" y="334.59" width="118.48" height="118.48" rx="9" ry="9" transform="translate(-109.15 582.92) rotate(-56.13)" fill="var(--parch-red)"/></g></g></svg><span>Sidequest</span></div>\n';

function addrLine(v) { return '<div class="econtactaddr">' + escHtml(v).replace(/\n/g, "<br>") + "</div>"; }
function plainLine(v) { return "<div>" + escHtml(v) + "</div>"; }
function linkLine(href, text) { return '<div><a href="' + escAttr(href) + '">' + escHtml(text) + "</a></div>"; }
// Only a valid address becomes a link; an older, unchecked one prints as plain text.
function emailLine(v) { return isEmail(v) ? linkLine("mailto:" + v, v) : plainLine(v); }
// The link keeps only digits and a leading "+" (and drops an extension), so phones don't refuse to dial it.
function phoneLine(v) { return /\d/.test(v) ? linkLine(phoneHref(v), v) : plainLine(v); }
// A web address with no scheme gets https:// (alone it would be a relative link). Any other scheme prints as plain text, not a link.
function websiteLine(v) {
  if (/^https?:/i.test(v)) return linkLine(v, v);
  return /^[a-z][a-z0-9+.-]*:/i.test(v) ? plainLine(v) : linkLine("https://" + v, v);
}

// One letterhead column. A brandmark alone (no fields) is reason enough to
// show it; `nameKey` leads in bold (the organization, not the person), `secondKey` follows plain.
function renderLetterColumn(heading, fields, nameKey, secondKey, brandmark) {
  if (!fields && !brandmark) return "";
  var lines = [];
  // With a name beside it the logo is decoration; alone, it is the only thing saying who prepared the export.
  var named = !!(fields && (fields[nameKey] || fields[secondKey]));
  if (brandmark) lines.push('<img class="ebrandmark" src="' + escAttr(brandmark) + '" alt="' + (named ? "" : "Brandmark") + '">');
  if (fields && fields[nameKey]) lines.push('<div class="econtactname">' + escHtml(fields[nameKey]) + "</div>");
  if (fields && fields[secondKey]) lines.push(plainLine(fields[secondKey]));
  if (fields && fields.address) lines.push(addrLine(fields.address));
  if (fields && fields.phone) lines.push(phoneLine(fields.phone));
  if (fields && fields.email) lines.push(emailLine(fields.email));
  if (fields && fields.website) lines.push(websiteLine(fields.website));
  return '<div class="ecol"><div class="echead">' + heading + "</div>" + lines.join("") + "</div>";
}

// "Prepared by" is the user's Settings info; "Prepared for" is the quest's
// Quest giver info. Either side can be empty; if only one is filled, it takes the left position alone.
function renderLetterhead(contact, client, brandmark) {
  var by = renderLetterColumn("Prepared by", contact, "company", "name", brandmark);
  var forWhom = renderLetterColumn("Prepared for", client, "org", "poc");
  if (!by && !forWhom) return "";
  return '<div class="eletterhead">' + (by || forWhom) + (by ? forWhom : "") + "</div>\n";
}

export function renderExportDocument(snapshot) {
  var p = snapshot.root;
  var toc = snapshot.sections.length > 1 ? '<nav class="etoc"><strong>Contents</strong><ul>' + renderTocEntry(snapshot.root) + "</ul></nav>" : "";
  var sections = snapshot.sections.map(renderSection).join("");
  var chartsById = {};
  snapshot.sections.forEach(function (n) { if (n.charts) chartsById[sectionId(n.id)] = n.charts; });
  var title = escHtml(p.name) + " (exported from Sidequest)";
  var html = "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>" + title + "</title>\n<style>" + EXPORT_CSS + "</style>\n</head>\n<body>\n<div class=\"ewrap\">\n";
  html += EXPORT_BRAND;
  html += renderLetterhead(snapshot.contact, snapshot.client, snapshot.brandmark);
  html += "<h1>" + escHtml(p.name) + " <span class=\"chip ereadonly\">Read only</span></h1>\n<p class=\"ehint\">" + (snapshot.shared ? "Shared" : "Exported") + " from Sidequest on " + escHtml(snapshot.exportedAt) + ".</p>\n";
  html += toc + sections;
  html += "<p class=\"efoot\">" + (snapshot.shared ? "Shared" : "Exported") + " from Sidequest on " + escHtml(snapshot.exportedAt) + ".</p>\n";
  // Escaping "</" stops a task name or note containing a literal "</script>"
  // from closing the tag early and corrupting the rest of the file.
  var chartsJson = JSON.stringify({ charts: chartsById }).replace(/<\//g, "<\\/");
  html += "</div>\n<script>window.__sqExport=" + chartsJson + ";</script>\n<script>" + RUNTIME_JS + "</script>\n</body>\n</html>\n";
  return html;
}

// Safe-ish filename: the quest's name, lowercased and slugged, plus today's
// date in plain ISO (sorts correctly regardless of the user's display setting).
export function exportFileName(p) {
  var slug = p.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "quest";
  return slug + "-" + iso(TODAY) + ".html";
}
