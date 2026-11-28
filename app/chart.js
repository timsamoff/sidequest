import { state, guildValues } from "./state.js";
import { viewGuild } from "./guild-view.js";
import { fmt, fmtY, addDays, addMonths, parseISO, TODAY } from "./dates.js";
import { velocityForecast, viewHist, inGuild, pset, totalUnits, checkpoints, planned, chartStart, counted, taskStart, taskEnd, chosen, dispQuest, findQuest, questBurn, questBurnTasks, burnTasks, short, isHiddenFromPlan, blockStartFor, blockEndFor, blockForDate, checkpointStep, globalActual, histAt, milestoneTasks, allMilestoneTasks } from "./model.js";
import { el, on } from "./dom.js";

export function svgEl(tag, attrs, text) {
  var e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
  if (text !== undefined) e.textContent = text; return e;
}
// Dismisses a tap-pinned tooltip when the user taps outside a chart (a tap does not blur on every phone browser). Shared by the burndown and the Gantt today-line tooltip, since only one is pinned at a time.
var dismissTip = null;
if (typeof document !== "undefined") document.addEventListener("pointerdown", function (e) {
  if (dismissTip && !(e.target && e.target.closest && (e.target.closest("svg.chart") || e.target.closest(".today")))) dismissTip();
});

// Charts already drawn in on this page visit, so a repaint does not replay the animation; moving to another page clears the list.
var burnShown = {}, burnView = null;
export function noteBurnView(view) { if (view !== burnView) { burnShown = {}; burnView = view; } }

function renderBurn(host, wide, cfg) {
  host.innerHTML = ""; delete host.dataset.forecast;
  host.style.position = "relative";
  var cps = cfg.cps, n = cps.length, pl = cfg.planned, acts = cfg.actual;
  var ymax = Math.max(cfg.total, 1); acts.forEach(function (a) { if (a !== null && a > ymax) ymax = a; });
  (cfg.scopeSteps || []).forEach(function (st) { if (st.v > ymax) ymax = st.v; });
  var tick = Math.max(1, Math.ceil(ymax / 8));
  var W = wide ? 960 : 640, H = wide ? 320 : 300, L = 40, R = 18, T = 16, B = 44;
  var svg = svgEl("svg", { "class": "chart", viewBox: "0 0 " + W + " " + H, role: "group", tabindex: "0" });
  svg.setAttribute("aria-label", cfg.label + " Use the left and right arrow keys to move between weeks.");
  function x(i) { return L + (W - L - R) * i / (n - 1); }
  function y(v) { return T + (H - T - B) * (1 - v / ymax); }
  for (var v = 0; v <= ymax; v += tick) {
    svg.appendChild(svgEl("line", { "class": "grid", x1: L, x2: W - R, y1: y(v), y2: y(v) }));
    svg.appendChild(svgEl("text", { "class": "axis", x: L - 10, y: y(v) + 4, "text-anchor": "end" }, String(v)));
  }
  // Thin the date labels on a long axis so they never run together.
  var every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((W - L - R) / 70))));
  cps.forEach(function (ms, i) { if (i % every === 0 || i === n - 1) svg.appendChild(svgEl("text", { "class": "axis", x: x(i), y: H - 16, "text-anchor": "middle" }, fmt(ms))); });
  // Each line reveals left to right via its own clipped group (a clip-rect,
  // not stroke-dasharray, which would fight Ideal's dash pattern).
  var animate = state.settings.animatedBurndown && !burnShown[cfg.key];
  var revealGroups = [];
  // x0 and w limit the reveal to part of the chart, so a line that starts partway across draws from its own start.
  function revealGroup(clipId, x0, w) {
    if (!animate) return svg;
    var clip = svgEl("clipPath", { id: clipId });
    var rect = svgEl("rect", { class: "burnreveal", x: x0 === undefined ? L : x0, y: 0, width: 0, height: H });
    rect.revealTo = w;
    clip.appendChild(rect);
    svg.appendChild(clip);
    var g = svgEl("g", { "clip-path": "url(#" + clipId + ")" });
    svg.appendChild(g);
    revealGroups.push(rect);
    return g;
  }
  var plannedHost = revealGroup("burnclip-planned-" + Math.random().toString(36).slice(2));
  plannedHost.appendChild(svgEl("polyline", { "class": "planned", points: pl.map(function (p, i) { return x(i) + "," + y(p); }).join(" ") }));
  // Actual only reaches its last recorded point, so its reveal stops there and the Forecast can start the moment it finishes.
  // The clip starts 8px left of the axis so the first dot, centered on it, is not cut in half.
  var lastActual = -1; acts.forEach(function (a, i) { if (a !== null) lastActual = i; });
  var actualHost = revealGroup("burnclip-actual-" + Math.random().toString(36).slice(2), lastActual >= 0 ? L - 8 : undefined, lastActual >= 0 ? x(lastActual) - L + 16 : undefined);
  var seg = [];
  function flush() { if (seg.length > 1) actualHost.appendChild(svgEl("polyline", { "class": "actual", points: seg.join(" ") })); seg = []; }
  acts.forEach(function (a, i) { if (a === null) { flush(); return; } seg.push(x(i) + "," + y(a)); });
  flush();
  acts.forEach(function (a, i) { if (a !== null) actualHost.appendChild(svgEl("circle", { "class": "dot", cx: x(i), cy: y(a), r: 5.5 })); });
  // Dotted projection from today's count to the pace-based finish, clipped at the right edge.
  var fc = cfg.forecast, fstop = null, fdot = null, fdotIdx = -1;
  if (fc && TODAY >= cps[0] && TODAY <= cps[n - 1]) {
    var fx = function (ms) { return L + (W - L - R) * (ms - cps[0]) / (cps[n - 1] - cps[0]); };
    var endMs = Math.min(fc.finish, cps[n - 1]), endV = Math.max(0, fc.open - fc.rate * (endMs - TODAY) / 86400000);
    if (endMs > TODAY) {
      var fHost = revealGroup("burnclip-forecast-" + Math.random().toString(36).slice(2), fx(TODAY) - 4, fx(endMs) - fx(TODAY) + 8);
      fHost.appendChild(svgEl("line", { "class": "forecast", x1: fx(TODAY), y1: y(fc.open), x2: fx(endMs), y2: y(endV) }));
      // The end dot sits outside the reveal clip, which would cut it in half at the chart edge; it fades in after the line has drawn.
      fdotIdx = revealGroups.length - 1;
      fdot = svgEl("circle", { "class": "forecastdot", cx: fx(endMs), cy: y(endV), r: 5.5 });
      if (animate) { fdot.style.opacity = "0"; fdot.style.transition = "opacity 250ms ease"; }
      svg.appendChild(fdot);
      fstop = { x: fx(endMs), y: y(endV), text: "At this pace you finish around " + fmtY(fc.finish) + ".", order: 2 };
      host.dataset.forecast = "1";
    }
  }
  // Tasks in scope: level, then a ramp (one chart step wide) ending on the date it changed.
  var ss = cfg.scopeSteps;
  if (ss && (ss.length > 1 || (ss.length === 1 && cfg.scopeEnd > ss[0].ms))) {
    var scopeHost = revealGroup("burnclip-scope-" + Math.random().toString(36).slice(2));
    var px = function (ms) { return L + (W - L - R) * Math.max(0, Math.min(1, (ms - cps[0]) / (cps[n - 1] - cps[0]))); };
    var sp = [], pv = null;
    var ramp = (cps[n - 1] - cps[0]) / (n - 1), pms = null;
    ss.forEach(function (st) {
      if (pv !== null) { sp.push(px(Math.max(pms, st.ms - ramp)) + "," + y(pv)); }
      sp.push(px(st.ms) + "," + y(st.v)); pv = st.v; pms = st.ms;
    });
    sp.push(px(cfg.scopeEnd) + "," + y(pv));
    scopeHost.appendChild(svgEl("polyline", { "class": "scope", points: sp.join(" ") }));
  }
  // Everything the user can point at or arrow to, left to right.
  var guide = svgEl("line", { "class": "guide", x1: 0, x2: 0, y1: T, y2: H - B });
  guide.style.display = "none"; svg.appendChild(guide);
  var stops = [];
  cps.forEach(function (ms, i) {
    var x0 = i === 0 ? L : (x(i - 1) + x(i)) / 2, x1 = i === n - 1 ? W - R : (x(i) + x(i + 1)) / 2;
    var hit = svgEl("rect", { "class": "hit", x: x0, y: T, width: Math.max(1, x1 - x0), height: H - B - T });
    svg.appendChild(hit);
    var ys = [y(pl[i])]; if (acts[i] !== null) ys.push(y(acts[i]));
    stops.push({ x: x(i), y: Math.min.apply(null, ys), text: cfg.tip ? cfg.tip(i) : fmtY(cps[i]), el: hit, week: i, order: 0 });
  });
  (cfg.marks || []).forEach(function (m) {
    if (m.ms < cps[0] || m.ms > cps[n - 1]) return;
    var cx = L + (W - L - R) * (m.ms - cps[0]) / (cps[n - 1] - cps[0]), cy = y(0), r = 6;
    svg.appendChild(svgEl("polygon", { "class": "mark", points: cx + "," + (cy - r) + " " + (cx + r) + "," + cy + " " + cx + "," + (cy + r) + " " + (cx - r) + "," + cy }));
    var mh = svgEl("circle", { "class": "hit", cx: cx, cy: cy, r: 11 });
    svg.appendChild(mh);
    stops.push({ x: cx, y: cy, text: m.text + ", " + fmtY(m.ms), el: mh, week: -1, order: 1 });
  });
  if (fstop) {
    var fh = svgEl("circle", { "class": "hit", cx: fstop.x, cy: fstop.y, r: 11 });
    svg.appendChild(fh); fstop.el = fh; fstop.week = -1; stops.push(fstop);
  }
  stops.sort(function (p, q) { return p.x - q.x || p.order - q.order; });

  var tip = el("div", { "class": "charttip", role: "status", "aria-live": "polite" }); tip.hidden = true;
  host.appendChild(svg); host.appendChild(tip);

  // Reveals each rect via a real width transition, once the chart is at least
  // half visible and the splash overlay, if any, has finished.
  if (animate && revealGroups.length) {
    var fullW = W - R - L, stepMs = 525, started = false;
    function splashGone() { var s = document.getElementById("splash"); return !s || s.hidden; }
    function fire() {
      if (started) return; started = true; burnShown[cfg.key] = true;
      revealGroups.forEach(function (rect, i) {
        rect.style.transition = "width " + stepMs + "ms ease";
        setTimeout(function () { rect.setAttribute("width", rect.revealTo || fullW); }, 20 + i * stepMs);
      });
      if (fdot) setTimeout(function () { fdot.style.opacity = "1"; }, 20 + (fdotIdx + 1) * stepMs);
    }
    function tryStart() {
      if (started) return;
      if (!splashGone()) { setTimeout(tryStart, 100); return; }
      fire();
    }
    if (typeof IntersectionObserver === "undefined") {
      tryStart();
    } else {
      var io = new IntersectionObserver(function (entries) {
        if (entries.some(function (e) { return e.isIntersecting; })) { io.disconnect(); tryStart(); }
      }, { threshold: 0.5 });
      io.observe(svg);
    }
  }

  var cur = -1, pinned = false;
  function hide() { cur = -1; tip.hidden = true; guide.style.display = "none"; }
  function show(k) {
    cur = k; var s = stops[k];
    tip.textContent = s.text; tip.hidden = false;
    guide.setAttribute("x1", s.x); guide.setAttribute("x2", s.x); guide.style.display = "";
    var r = svg.getBoundingClientRect(), hr = host.getBoundingClientRect(), sc = r.width / W;
    var px = (r.left - hr.left) + s.x * sc, py = (r.top - hr.top) + s.y * sc, w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(0, Math.min(px - w / 2, hr.width - w)) + "px";
    tip.style.top = (py - h - 12 < 0 ? py + 14 : py - h - 12) + "px";
  }
  // Where a keyboard user lands first: the latest week that has an actual point.
  function startStop() {
    var best = 0;
    stops.forEach(function (s, k) { if (s.week >= 0 && acts[s.week] !== null) best = k; });
    return best;
  }
  stops.forEach(function (s, k) {
    on(s.el, "mouseenter", function () { show(k); });
    on(s.el, "mouseleave", function () { if (!pinned) hide(); });
    on(s.el, "click", function () { pinned = true; dismissTip = clear; show(k); });
  });
  function clear() { pinned = false; hide(); }
  on(svg, "focus", function () { pinned = true; dismissTip = clear; if (cur < 0) show(startStop()); });
  on(svg, "blur", clear);
  // The focus ring is for keyboard users: hide it when focus came from a tap or click,
  // and bring it back the moment a key is pressed.
  on(svg, "pointerdown", function () { svg.classList.add("nofocusring"); });
  on(svg, "keydown", function (e) {
    svg.classList.remove("nofocusring");
    var nk = cur;
    if (e.key === "ArrowRight") nk = cur < 0 ? 0 : Math.min(stops.length - 1, cur + 1);
    else if (e.key === "ArrowLeft") nk = cur < 0 ? stops.length - 1 : Math.max(0, cur - 1);
    else if (e.key === "Home") nk = 0;
    else if (e.key === "End") nk = stops.length - 1;
    else if (e.key === "Escape") { if (cur >= 0) { e.preventDefault(); e.stopPropagation(); clear(); } return; }
    else return;
    e.preventDefault(); pinned = true; show(nk);
  });
}

// Planned is exact (names finishing tasks). Actual comes from recorded history,
// so it can say which tasks were completed in a period, and how many were in scope.
function nameList(ts, withQuest) {
  var names = ts.slice(0, 6).map(function (t) { return (withQuest ? dispQuest(t) + ": " : "") + t.what; });
  return names.join(", ") + (ts.length > 6 ? ", and " + (ts.length - 6) + " more" : "");
}
function weekTip(cps, i, pl, act, scopes, tasks, span, withQuest) {
  var days = Math.round(span / 86400000), unit = days === 1 ? "day" : days === 7 ? "week" : "period";
  var lines = [(days === 1 ? "" : days === 7 ? "Week of " : "From ") + fmtY(cps[i]), "Planned: " + pl[i] + " remaining"];
  if (act[i] !== null) lines.push("Actual: " + act[i] + " remaining" + (scopes[i] !== null ? " of " + scopes[i] + " in scope" : ""));
  // Jira-style: added or removed work is called out, not left looking like progress.
  var prev = null;
  for (var j = i - 1; j >= 0 && prev === null; j--) if (scopes[j] !== null) prev = scopes[j];
  if (scopes[i] !== null && prev !== null && scopes[i] !== prev) lines.push(scopes[i] > prev ? "Scope grew from " + prev + " to " + scopes[i] : "Scope fell from " + prev + " to " + scopes[i]);
  var fin = tasks.filter(function (t) { var e = taskEnd(t); return e <= cps[i] && (i === 0 || e > cps[i - 1]); });
  if (fin.length) lines.push("Finishing: " + nameList(fin, withQuest));
  var done = tasks.filter(function (t) { if (!t.doneAt) return false; var d = parseISO(t.doneAt); return d >= cps[i] && d < cps[i] + span; });
  if (done.length) lines.push((days === 1 ? "Completed that day: " : "Completed this " + unit + ": ") + nameList(done, withQuest));
  return lines.join("\n");
}

// Total scope over the chart's range from a recorded history, plus today's live count.
export function scopeSteps(cps, hist, liveCount) {
  var start = cps[0], last = cps[cps.length - 1], end = Math.min(TODAY, last), out = [];
  function add(ms, v) { if (!out.length || out[out.length - 1].v !== v) out.push({ ms: ms, v: v }); }
  var first = histAt(hist, start);
  if (first) add(start, first[0]);
  Object.keys(hist).sort().forEach(function (k) { var ms = parseISO(k); if (ms > start && ms <= end) add(ms, hist[k][0]); });
  if (TODAY >= start && TODAY <= last) add(TODAY, liveCount);
  return { steps: out, end: end };
}

export function drawChart(host, wide) {
  var total = totalUnits(), cps = checkpoints(), n = cps.length, ga = globalActual(cps);
  var pl = cps.map(planned), tasks = burnTasks(), span = checkpointStep() * 86400000, sc = scopeSteps(cps, viewHist(), total);
  renderBurn(host, wide, {
    key: "global",
    forecast: velocityForecast(tasks, guildValues(viewGuild()).days, cps[0]),
    cps: cps, planned: pl, actual: ga.actual, total: total, scopeSteps: sc.steps, scopeEnd: sc.end,
    label: "Burndown chart. Planned tasks remaining fall from " + pl[0] + " to " + pl[n - 1] + " between " + fmt(cps[0]) + " and " + fmt(cps[n - 1]) + ". An orange line shows the tasks in scope.",
    tip: function (i) { return weekTip(cps, i, pl, ga.actual, ga.scope, tasks, span, true); }
  });
}

// One quest's burndown.
export function drawQuestChart(host, p, wide) {
  var bd = questBurn(p);
  if (!bd) { host.innerHTML = ""; return false; }
  var cps = bd.cps, n = cps.length, pl = bd.planned, span = bd.stepDays * 86400000;
  var marks = milestoneTasks(p.id).map(function (t) { return { ms: taskEnd(t), text: t.what }; });
  var sc = scopeSteps(cps, p.hist, bd.total);
  renderBurn(host, wide, {
    key: "quest:" + p.id + (wide ? ":wide" : ""),
    forecast: velocityForecast(bd.tasks, pset(p.id).days, cps[0]),
    cps: cps, planned: pl, actual: bd.actual, total: bd.total, marks: marks, scopeSteps: sc.steps, scopeEnd: sc.end,
    label: "Burndown chart for " + p.name + ". Planned tasks remaining fall from " + pl[0] + " to " + pl[n - 1] + " between " + fmt(cps[0]) + " and " + fmt(cps[n - 1]) + ". An orange line shows the tasks in scope.",
    tip: function (i) { return weekTip(cps, i, pl, bd.actual, bd.scope, bd.tasks, span, false); }
  });
  return true;
}

// Hides month labels that would run into each other on a narrow chart. Labels
// that carry a year win over plain ones, and nothing changes while the chart has no width.
function thinMonthLabels(months) {
  if (!months.isConnected || !months.offsetWidth) return;
  var spans = [].slice.call(months.children), kept = [];
  spans.forEach(function (sp) { sp.hidden = false; });
  var rects = spans.map(function (sp) { return sp.getBoundingClientRect(); });
  function fits(i) { return kept.every(function (k) { return rects[i].right + 6 <= rects[k].left || rects[i].left >= rects[k].right + 6; }); }
  spans.forEach(function (sp, i) { if (sp.textContent.indexOf("’") >= 0 || sp.textContent.indexOf("'") >= 0) { if (fits(i)) kept.push(i); } });
  spans.forEach(function (sp, i) { if (kept.indexOf(i) < 0 && fits(i)) kept.push(i); });
  spans.forEach(function (sp, i) { sp.hidden = kept.indexOf(i) < 0; });
}
// Draws a timeline: the month header, one lane per entry, the milestones lane,
// and the today line. Shared by the all-quests Timeline and each quest's Timeline.
function timelineNode(lanes, mss, rs, maxEnd, hint) {
  var wrap = el("div", { "class": "range" });
  mss.forEach(function (m) { if (m.date > maxEnd) maxEnd = m.date; });
  var capEnd = addMonths(rs, 25); if (maxEnd > capEnd) maxEnd = capEnd;
  var e0 = new Date(maxEnd);
  var re = Date.UTC(e0.getUTCFullYear(), e0.getUTCMonth() + 1, 1);
  function pct(ms) { return Math.max(0, Math.min(100, 100 * (ms - rs) / (re - rs))); }
  var months = el("div", { "class": "months" });
  var mcount = 0, cur = rs;
  while (cur < re && mcount < 30) {
    var dd = new Date(cur), lab = dd.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
    if (mcount === 0 || dd.getUTCMonth() === 0) lab += " '" + String(dd.getUTCFullYear()).slice(2);
    months.appendChild(el("span", { style: "left:" + pct(cur) + "%" }, lab));
    cur = addMonths(cur, 1); mcount++;
  }
  wrap.appendChild(months);
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(function () { thinMonthLabels(months); }).observe(months);
  var area = el("div", { style: "position:relative" });
  lanes.forEach(function (ln) {
    var lane = el("div", { "class": "lane" });
    var nm = el("div", { "class": "lname" }, ln.name); nm.appendChild(el("span", { "class": "ldates" }, ln.dates)); lane.appendChild(nm);
    var tr = el("div", { "class": "track" });
    ln.bars.forEach(function (bar) {
      var left = pct(bar.a), right = bar.b === null ? 100 : pct(bar.b);
      tr.appendChild(el("div", { "class": "bar " + bar.cls, style: "left:" + left + "%;width:" + Math.max(0.6, right - left) + "%" }));
    });
    lane.appendChild(tr); area.appendChild(lane);
  });
  var ml = el("div", { "class": "lane" }); ml.appendChild(el("div", { "class": "lname" }, "Milestones"));
  var mt = el("div", { "class": "track" });
  // Each diamond is a real control. renderTimeline() (views.js) attaches the
  // edit handler by data-ms-id, so this module needs no dialog import.
  mss.forEach(function (m) { mt.appendChild(el("span", { "class": "ms", "data-ms-id": m.id, role: "button", tabindex: "0", "aria-label": "Milestone: " + m.text + ", " + fmtY(m.date), style: "left:" + pct(m.date) + "%", title: m.text + ", " + fmtY(m.date) })); });
  ml.appendChild(mt); area.appendChild(ml);
  if (TODAY >= rs && TODAY <= re) {
    var todayLine = el("div", { "class": "today", role: "button", tabindex: "0", "aria-label": "Today, " + fmtY(TODAY), style: "left:" + pct(TODAY) + "%" });
    area.appendChild(todayLine);
    var tip = el("div", { "class": "todaytip", role: "status", "aria-live": "polite" }); tip.hidden = true;
    area.appendChild(tip);
    var pinned = false;
    function hide() { tip.hidden = true; }
    function show() {
      tip.textContent = "Today, " + fmtY(TODAY); tip.hidden = false;
      var lr = todayLine.getBoundingClientRect(), ar = area.getBoundingClientRect();
      var px = lr.left - ar.left, py = lr.top - ar.top, w = tip.offsetWidth, h = tip.offsetHeight;
      tip.style.left = Math.max(0, Math.min(px - w / 2, ar.width - w)) + "px";
      tip.style.top = Math.max(0, py - h - 10) + "px";
    }
    function clear() { pinned = false; hide(); }
    on(todayLine, "mouseenter", show);
    on(todayLine, "mouseleave", function () { if (!pinned) hide(); });
    on(todayLine, "click", function () { pinned = true; dismissTip = clear; show(); });
    on(todayLine, "focus", function () { pinned = true; dismissTip = clear; show(); });
    on(todayLine, "blur", clear);
    on(todayLine, "keydown", function (e) { if (e.key === "Escape") { e.preventDefault(); clear(); } });
  }
  wrap.appendChild(area);
  if (hint) wrap.appendChild(el("p", { "class": "hint", style: "margin-top:10px" }, hint));
  return wrap;
}

export function rangeBlock() {
  var s0 = chartStart(), d0 = new Date(s0);
  var rs = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), 1);
  var lanes = [], groups = {}, order = [];
  counted().forEach(function (t) {
    if (t.block === 0 || isHiddenFromPlan(t) || !inGuild(t)) return;
    var g = groups[t.questId], a = taskStart(t), b = taskEnd(t);
    if (!g) { g = groups[t.questId] = { questId: t.questId, name: dispQuest(t), a: a, b: b }; order.push(t.questId); }
    if (a < g.a) g.a = a;
    if (b > g.b) g.b = b;
  });
  var maxEnd = addDays(s0, 400);
  order.forEach(function (pid) {
    var g = groups[pid], p = findQuest(pid), bars = [{ a: g.a, b: g.b, cls: "" }], dates = fmt(g.a) + " to " + fmt(g.b), due = p && p.due ? parseISO(p.due) : null;
    if (due && due > g.b) { bars.push({ a: addDays(g.b, 1), b: due, cls: "est" }); dates += ", due " + fmtY(due); if (due > maxEnd) maxEnd = due; }
    lanes.push({ name: g.name, bars: bars, dates: dates });
  });
  var c = chosen(), openEnded = false;
  if (c && c.start) {
    var ca = parseISO(c.start), cb;
    if (c.due) { cb = parseISO(c.due); lanes.push({ name: c.name, bars: [{ a: ca, b: cb, cls: "" }], dates: fmt(ca) + " to " + fmtY(cb) }); if (cb > maxEnd) maxEnd = cb; }
    else { openEnded = true; lanes.push({ name: c.name, bars: [{ a: ca, b: null, cls: "open" }], dates: "from " + fmtY(ca) }); }
  }
  // Labeled by quest name since the Timeline shows every quest's milestones together.
  var mss = allMilestoneTasks().map(function (t) { var p = findQuest(t.questId); return { id: t.id, text: (p ? p.name + ": " : "") + t.what, date: taskEnd(t) }; });
  var wrap = timelineNode(lanes, mss, rs, maxEnd, openEnded ? "The chosen quest has no length set, so its bar runs open-ended." : "");
  return { node: wrap, milestones: mss };
}

// A quest's timeline: a lane per scheduled task plus that quest's
// milestones. Backlog tasks have no dates, so they are counted, not drawn.
export function questRangeBlock(p) {
  var ts = questBurnTasks(p).slice().sort(function (x, y) { return taskStart(x) - taskStart(y); });
  var mss = milestoneTasks(p.id).map(function (t) { return { id: t.id, text: t.what, date: taskEnd(t) }; });
  var nb = counted().filter(function (t) { return t.questId === p.id && t.block === 0 && !t.issue; }).length;
  var backlog = nb ? " " + nb + (nb === 1 ? " backlog task is" : " backlog tasks are") + " not shown until scheduled." : "";
  if (!ts.length) return { node: el("p", { "class": "hint" }, "Nothing is scheduled yet. Create a task with a due date to see them here." + backlog), milestones: mss, empty: true };
  var first = Infinity, maxEnd = -Infinity;
  var lanes = ts.map(function (t) {
    var a = taskStart(t), b = taskEnd(t);
    // A pale band behind the task's bar shows the block(s) it sits in: from the
    // block holding its start to the block holding its due date.
    var sb = t.start ? blockForDate(p.id, a) : null;
    var bandA = blockStartFor(p.id, Math.min(sb === null ? t.block : sb, t.block)), bandB = blockEndFor(p.id, t.block);
    if (bandA < first) first = bandA;
    if (a < first) first = a;
    if (bandB > maxEnd) maxEnd = bandB;
    if (b > maxEnd) maxEnd = b;
    return { name: short(t.what, 60), bars: [{ a: bandA, b: bandB, cls: "blk" }, { a: a, b: b, cls: t.status === "Completed" ? "done" : t.status === "In progress" ? "work" : t.status === "Unpursued" ? "unp" : "new" }], dates: fmt(a) + " to " + fmt(b) };
  });
  mss.forEach(function (m) { if (m.date < first) first = m.date; });
  var f0 = new Date(first), rs = Date.UTC(f0.getUTCFullYear(), f0.getUTCMonth(), 1);
  return { node: timelineNode(lanes, mss, rs, maxEnd, ""), milestones: mss, empty: false };
}
