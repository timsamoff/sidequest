import { DAY, iso, parseISO, TODAY } from "./dates.js";
import { findAnyTask, syncTaskBlocks } from "./model.js";
import { notify, newPin, inClaude, playSfx } from "./dom.js";
import { recordHistory, recordQuestHistory, sweepQuestCompletion } from "./lifecycle.js";
import { renderAll } from "./app.js";
import { isDialCode, setPhoneMemory } from "./phone.js";
import { newGuild, guildsOn, account, guildNameOf, leadsGuild } from "./guild-view.js";

export var KEY2 = "sidequest-template-v1", UIKEY = "sidequest-template-ui";
export var STATUSES = ["Not started", "In progress", "Completed"];
// An extra status only an issue can have: closed without being fixed.
export var UNPURSUED = "Unpursued";
export var CHECKPOINTS = 7;
export var APP_VERSION = "1.5.0";
export var APP_NAME = "Sidequest";

export function S(v, max) { return typeof v === "string" ? v.slice(0, max || 500) : ""; }
export function st(id, text, done) { return { id: id, text: text, done: done === true }; }
export function task(id, block, questId, what, done, steps, extra) {
  var t = { id: id, block: block, questId: questId, what: what, done: done, status: "Not started", notes: "", steps: steps || [], custom: false, start: "", due: "", est: 0, added: "", launch: false, milestone: false, assignees: [], issue: false };
  if (extra) Object.keys(extra).forEach(function (k) { t[k] = extra[k]; });
  return t;
}
// A quest's lifecycle: "candidate" or "active". Promoted in place -- the
// same record and id carry through candidate -> active -> vaulted, never a second record.
export function quest(id, name, status, extra) {
  var p = { id: id, name: name, status: status, guild: "", by: "", start: "", days: 7, due: "", notes: "", vault: null, linkedQuestIds: [], hist: {}, lastSlip: null, wasPinned: false, justReopened: false, hideDone: { tasks: false, issues: false }, touched: "", sig: "", client: { org: "", poc: "", phone: "", email: "", address: "", website: "", coin: "", per: "Hour" } };
  if (extra) Object.keys(extra).forEach(function (k) { p[k] = extra[k]; });
  return p;
}
// The name other modules import. The single-file build cannot rename an import (`quest as makeQuest`), so this is a real export.
// `by` records the signed-in maker, who alone may move a Candidate to another guild.
export function makeQuest(id, name, status, extra) { return quest(id, name, status, Object.assign({ guild: newGuild(), by: account.user ? account.user.id : "" }, extra)); }
export function sampleData() {
  var n = new Date(), D = 86400000;
  var thisMon = Date.UTC(n.getFullYear(), n.getMonth(), n.getDate() - ((n.getDay() + 6) % 7));
  var m0 = thisMon - 14 * D;
  function day(k) { return new Date(m0 + k * D).toISOString().slice(0, 10); }
  var yest = new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate() - 1)).toISOString().slice(0, 10);
  var lastWeek = new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate() - 7)).toISOString().slice(0, 10);
  // History entries are [tasks in scope, tasks still open], keyed by the day recorded.
  var appHistory = {}; appHistory[day(0)] = [5, 5]; appHistory[day(5)] = [5, 4]; appHistory[day(9)] = [6, 5];
  // Runs a little late, then ahead, then lands on time, so its Burndown crosses the planned line.
  var doneHistory = {}; doneHistory[day(-28)] = [4, 4]; doneHistory[day(-20)] = [4, 3]; doneHistory[day(-15)] = [4, 2]; doneHistory[day(-12)] = [4, 1]; doneHistory[day(-1)] = [4, 0];
  // An eleventh task was added on day 9, so the main burndown's scope line steps up once.
  var allHistory = {}; allHistory[day(0)] = [16, 16]; allHistory[day(5)] = [16, 15]; allHistory[day(6)] = [16, 14]; allHistory[day(9)] = [17, 15]; allHistory[day(11)] = [17, 14]; allHistory[day(13)] = [17, 13];
  // Three of five tasks finished at a steady pace, so its Burndown shows a Forecast line to a finish inside the chart.
  var newsHistory = {}; newsHistory[day(0)] = [5, 5]; newsHistory[day(6)] = [5, 4]; newsHistory[day(11)] = [5, 3]; newsHistory[day(13)] = [5, 2];
  var quests = [
    // pApp <-> pSite demonstrates a bidirectional quest link.
    quest("pApp", "Sample App", "active", { hist: appHistory, notes: "A simple habit tracker. Keep the first version small and add features after the beta.", linkedQuestIds: ["pSite"] }),
    quest("pSite", "Sample Website", "active", { start: day(14), linkedQuestIds: ["pApp"] }),
    quest("pGame", "Sample Game", "active", { start: day(21), days: 14, due: day(21 + 122) }),
    quest("pNews", "Sample Newsletter", "active", { start: day(0), hist: newsHistory, notes: "A monthly note to readers. Three issues are out and the next two are scheduled." }),
    quest("pExt", "Sample Browser Extension", "candidate", { start: day(28), notes: "A small tool that could ship in a month" }),
    quest("pCli", "Sample Command-Line Tool", "candidate", { notes: "Would save time on your own quests" }),
    // Demonstrates a Complete quest: drops out of In progress but still shows in the plain Quests list.
    quest("pDone", "Sample Finished Quest", "complete", { start: day(-28), notes: "Shipped and wrapped up.", hist: doneHistory }),
    // Demonstrates an In progress quest with nothing scheduled yet; untouched for 45 days, so it also shows Gathering dust.
    quest("pNext", "Sample Next Quest", "active", { touched: new Date(n.getTime() - 45 * D).toISOString().slice(0, 10), notes: "Chosen, but nothing scheduled yet." })
  ];
  var tasks = [
    task("a1", 1, "pApp", "Sketch the main screens", "Sketches for every screen", [st("a1a", "Sketch the home screen", true), st("a1b", "Sketch the sign-in screen", true), st("a1c", "Sketch the settings screen", true)], { status: "Completed", doneAt: lastWeek }),
    task("a2", 2, "pApp", "Build the sign-in flow", "People can sign up and log in", [st("a2a", "Build the sign-up form", true), st("a2b", "Connect to a login service"), st("a2c", "Handle wrong passwords")], { status: "In progress" }),
    task("a3", 3, "pApp", "Build the home screen", "The list loads quickly and scrolls smoothly", [st("a3a", "Show the list of items", true), st("a3b", "Add pull to refresh"), st("a3c", "Handle an empty list")], { status: "In progress", notes: "Ask a friend to try this on an older phone before moving on." }),
    task("a4", 4, "pApp", "Run a beta with five friends", "Five people have tried it and sent notes", [st("a4a", "Pick five testers"), st("a4b", "Send the beta link"), st("a4c", "Collect and sort the feedback")], { milestone: true }),
    task("a5", 5, "pApp", "Submit to the app store", "The app is live", [st("a5z", "Choose the first app store", true), st("a5a", "Write the store description"), st("a5b", "Prepare screenshots"), st("a5c", "Submit for review")], { launch: true }),
    task("a6", 0, "pApp", "Add a dark mode", "Every screen passes a contrast check in dark mode", []),
    // Issues: one with no due date (not Backlog), one with a due date (scheduled like a task), and one resolved.
    task("i1", 0, "pApp", "Sign-in button misses taps on small phones", "", [], { issue: true, notes: "Seen on two older phones. Check the button’s tap area." }),
    task("i2", 3, "pApp", "Home screen flickers when it first loads", "", [], { issue: true }),
    task("i3", 0, "pApp", "Wrong icon on the settings screen", "", [], { issue: true, status: "Completed" }),
    task("w1", 1, "pSite", "Write the page copy", "Every page has final text", [st("w1a", "Write the home page", true), st("w1b", "Write the about page"), st("w1c", "Write the contact page")], { status: "In progress" }),
    task("w2", 2, "pSite", "Build the layout", "Pages look right on a phone and a laptop", [st("w2a", "Build the header and footer"), st("w2b", "Make the layout work on phones"), st("w2c", "Compress the images")]),
    task("w3", 3, "pSite", "Launch the site", "The site is live and checked", [st("w3a", "Point the domain at the site"), st("w3b", "Check every page on a phone"), st("w3c", "Announce it")], { launch: true }),
    task("i4", 0, "pSite", "Contact link opens a blank page on phones", "", [], { issue: true, status: "In progress", launch: true }),
    task("n1", 1, "pNews", "Pick a name and a format", "A name and a one-page outline", [st("n1a", "Choose a name", true), st("n1b", "Outline the format", true)], { status: "Completed" }),
    task("n2", 2, "pNews", "Write the first issue", "A finished issue ready to send", [st("n2a", "Draft the issue", true), st("n2b", "Proofread it", true)], { status: "Completed" }),
    task("n3", 3, "pNews", "Set up the mailing list", "Readers can sign up and receive an issue", [st("n3a", "Pick a mailing tool", true), st("n3b", "Add a sign-up form", true)], { status: "Completed" }),
    task("n4", 4, "pNews", "Write the second issue", "A finished issue ready to send", [st("n4a", "Draft the issue"), st("n4b", "Proofread it")], { status: "In progress" }),
    task("n5", 5, "pNews", "Send to the first fifty readers", "Fifty readers have the first issue", [st("n5a", "Collect fifty addresses"), st("n5b", "Send the issue")], { launch: true }),
    task("g1", 1, "pGame", "Prototype the core mechanic", "Someone can play for one minute", [st("g1a", "Make the player move"), st("g1b", "Add one obstacle"), st("g1c", "Add a win and a lose state")]),
    task("g2", 2, "pGame", "Make the first ten levels", "Ten levels load and can be finished start to end"),
    task("g3", 3, "pGame", "Playtest and polish", "Three playtests done and the top problems fixed", [st("g3a", "Run three playtests"), st("g3b", "Fix the top five problems"), st("g3d", "Decide free or paid"), st("g3c", "Record a trailer")], { milestone: true }),
    task("g4", 0, "pGame", "Add a level editor", "Players can build, save, and share a level"),
    // A Candidate with tasks of its own: they show on its page but count nowhere until it is promoted.
    task("e1", 1, "pExt", "Sketch the toolbar button", "A mockup you would be happy to click", [st("e1a", "Pick an icon style"), st("e1b", "Mock up the popup")]),
    task("e2", 0, "pExt", "Decide which browsers to support", "A short list of browsers"),
    task("d1", 1, "pDone", "Design the feature", "The design is agreed", [st("d1a", "Sketch the approach", true), st("d1b", "Get sign-off", true)], { status: "Completed", doneAt: day(-22) }),
    task("d2", 2, "pDone", "Build the core feature", "It works end to end", [st("d2a", "Build the happy path", true), st("d2b", "Handle errors", true)], { status: "Completed", doneAt: day(-15) }),
    task("d3", 3, "pDone", "Test it", "The top bugs are fixed", [st("d3a", "Run through every screen", true), st("d3b", "Fix what’s broken", true)], { status: "Completed", doneAt: day(-8) }),
    task("d4", 4, "pDone", "Ship it", "It’s live", [st("d4a", "Write the release notes", true), st("d4b", "Announce it", true)], { status: "Completed", doneAt: day(-1) })
  ];
  var EST = { a1: 3, a2: 6, a3: 8, a4: 4, a5: 5, a6: 4, i2: 2, w1: 3, w2: 10, w3: 2, g1: 12, g2: 20, g3: 8, g4: 16, e1: 4, e2: 1, d1: 6, d2: 12, d3: 8, d4: 3 };
  tasks.forEach(function (t) { if (EST[t.id]) t.est = EST[t.id]; });
  // When the finished tasks were completed (Sample Finished Quest's are a bit late, early, then on time).
  var DONE = { n1: day(6), n2: day(11), n3: day(13), i3: day(10), a1: day(5), d1: day(-20), d2: day(-15), d3: day(-12), d4: day(-1) };
  tasks.forEach(function (t) { if (DONE[t.id]) t.doneAt = DONE[t.id]; });
  // Explicit start/due dates for every scheduled task. A start date is only
  // set when the task's estimate is light enough the block would otherwise look misleadingly full.
  var SCHEDULE = {
    a1: { start: day(2), due: day(4) }, a2: { start: day(9), due: day(12) }, a3: { start: day(18), due: day(20) },
    a4: { start: day(25), due: day(27) }, a5: { start: day(31), due: day(34) }, i2: { start: day(16), due: day(19) },
    w1: { start: day(19), due: day(20) }, w2: { start: day(22), due: day(27) }, w3: { due: day(34) },
    g2: { start: day(37), due: day(47) }, g3: { start: day(55), due: day(58) },
    e1: { start: day(29), due: day(32) }, n1: { due: day(5) }, n2: { due: day(12) }, n3: { due: day(19) }, n4: { due: day(26) }, n5: { due: day(33) }, d1: { due: day(-25) }, d2: { due: day(-18) }, d3: { due: day(-11) }, d4: { due: day(-4) }
  };
  tasks.forEach(function (t) {
    var s = SCHEDULE[t.id]; if (!s) return;
    if (s.start) t.start = s.start;
    t.due = s.due;
  });
  // Shorter than its two-week block: starts two days in, due a week later.
  tasks.forEach(function (t) { if (t.id === "g1") { t.start = day(23); t.due = day(30); } });
  // A Backlog task can keep a start date with no due date.
  tasks.forEach(function (t) { if (t.id === "g4") t.start = day(40); });
  // Sample App's last task joined the plan after the quest started: a scope change.
  tasks.forEach(function (t) { if (t.id === "a5") t.added = day(9); });
  var ago = new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate() - 6)).toISOString().slice(0, 10);
  var soon = new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate() + 3)).toISOString().slice(0, 10);
  return {
    tasks: tasks,
    quests: quests,
    // Odd jobs: two overdue, one dated, one undated, three completed.
    jobs: [
      { id: "j1", text: "Renew the domain name", done: false, due: yest },
      { id: "j2", text: "Back up the photos folder", done: false, due: soon },
      { id: "j3", text: "Reply to the print shop", done: false, due: "" },
      { id: "j4", text: "Update the email signature", done: true, due: "" },
      { id: "j5", text: "Mail the signed contract", done: false, due: ago },
      { id: "j6", text: "Order new business cards", done: true, due: ago },
      { id: "j7", text: "Clear out the downloads folder", done: true, due: "" }
    ],
    workshop: [
      { id: "p1", text: "Try a new game engine", note: "Not urgent, but worth trying someday", created: day(-12), pin: newPin() },
      { id: "p2", text: "Write up lessons learned", note: "After the website launches", created: day(-5), pin: newPin() },
      { id: "p3", text: "Redesign the logo", note: "", created: day(-20), pin: newPin(), vault: { at: yest, why: "removed" } }
    ],
    // Decisions attach through a required step link. d3 is a vaulted example.
    decisions: [
      { id: "d1", q: "Which app store should you launch on first?", a: "Start with one store, then add the other.", step: "a5z" },
      { id: "d2", q: "Will the game be free, paid, or free with a paid upgrade?", a: "", step: "g3d" },
      { id: "d3", q: "Should the site use a page builder?", a: "No, plain pages are enough.", step: "w3a" }
    ],
    hist: allHistory,
    start: day(0)
  };
}
export function defaults() {
  var d = sampleData();
  return {
    v: 5, start: d.start, days: 7, guildMeta: {},
    tasks: d.tasks, hist: d.hist,
    decisions: d.decisions, quests: d.quests, workshop: d.workshop, jobs: d.jobs, hand: [], bin: [],
    pins: ["quest:pApp"],
    settings: { theme: "auto", dateFormat: "us", coinFormat: "us", blockWord: "Sprint", hideWelcome: false, showSplash: true, animatedBurndown: true, animatedReroll: true, lastBackup: "", since: iso(TODAY), binDays: 30, dustDays: 30, wipLimit: 0, contact: { name: "", company: "", phone: "", email: "", address: "", website: "" }, brandmark: "", audio: true, completionFx: true, hideDoneErrands: false, hideDoneTasks: true, hideBacklog: false, dialCode: "1", affirmationBucket: [], dismissedUpdateVersion: "", seenVersion: "", guildOrgs: {}, hiddenQuests: [] }
  };
}

// Guild members assigned to a task or issue, kept with their names so the page reads offline.
export function cleanAssignees(raw) {
  var seen = {};
  return (Array.isArray(raw) ? raw : []).filter(function (a) {
    if (!a || typeof a.id !== "string" || !a.id || a.id.length > 64 || seen[a.id]) return false;
    seen[a.id] = true; return true;
  }).slice(0, 30).map(function (a) { return { id: a.id, name: S(a.name, 120) }; });
}
export function guildTag(v) { return typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : ""; }
var BLOCK_WORDS = ["Block", "Sprint", "Iteration", "Phase", "Week"];
function guildDefaults() { return { start: iso(TODAY), days: 7, hist: {}, blockWord: "Sprint", wipLimit: 0, binDays: 30 }; }
// Each shared guild's schedule defaults, burndown history, and settings; the personal guild keeps the old fields.
export function cleanGuildMeta(raw) {
  var out = {};
  if (!raw || typeof raw !== "object") return out;
  Object.keys(raw).slice(0, 400).forEach(function (g) {
    var m = raw[g];
    if (!guildTag(g) || !m || typeof m !== "object") return;
    var d = guildDefaults();
    if (isISO(m.start)) d.start = m.start;
    if (typeof m.days === "number" && m.days >= 1 && m.days <= 30) d.days = Math.round(m.days);
    d.hist = cleanHist(m.hist);
    if (BLOCK_WORDS.indexOf(m.blockWord) >= 0) d.blockWord = m.blockWord;
    if ([0, 2, 3, 4, 5].indexOf(m.wipLimit) >= 0) d.wipLimit = m.wipLimit;
    if (BIN_DAYS.indexOf(m.binDays) >= 0) d.binDays = m.binDays;
    out[g] = d;
  });
  return out;
}
// The personal guild's values, read and written through the fields it always used.
var personalValues = {
  get start() { return state.start; }, set start(v) { state.start = v; },
  get days() { return state.days; }, set days(v) { state.days = v; },
  get hist() { return state.hist; }, set hist(v) { state.hist = v; },
  get blockWord() { return state.settings.blockWord; }, set blockWord(v) { state.settings.blockWord = v; },
  get wipLimit() { return state.settings.wipLimit; }, set wipLimit(v) { state.settings.wipLimit = v; },
  get binDays() { return state.settings.binDays; }, set binDays(v) { state.settings.binDays = v; }
};
// One guild's values to read or change; "" is the personal guild. A guild seen for the first time gets defaults.
export function guildValues(g) {
  if (!g) return personalValues;
  if (!state.guildMeta[g]) state.guildMeta[g] = guildDefaults();
  return state.guildMeta[g];
}

export var BIN_KINDS = ["quest", "idea"];
export var BIN_DAYS = [7, 30, 60, 90];
// Bin entries keep the removed records as saved; restoring re-runs normalize() on the whole state,
// so an entry from an older version is brought up to date then. Here only the shape is checked.
export function cleanBin(raw) {
  if (!Array.isArray(raw)) return [];
  var need = { quest: "quests", idea: "workshop" };
  return raw.filter(function (e) {
    if (!e || typeof e.id !== "string" || !isISO(e.at) || BIN_KINDS.indexOf(e.kind) < 0 || !e.data || typeof e.data !== "object") return false;
    var list = e.data[need[e.kind]];
    return Array.isArray(list) && list.length && list[0] && typeof list[0].id === "string";
  }).slice(0, 1000).map(function (e) {
    return { id: S(e.id, 40), at: e.at, kind: e.kind, title: S(e.title, 300), data: e.data, guild: e.kind === "quest" ? guildTag(e.guild) : "" };
  });
}

export function cleanHand(ids, jobs) {
  var seen = {};
  return (Array.isArray(ids) ? ids : []).filter(function (id) {
    if (typeof id !== "string" || seen[id]) return false;
    var j = jobs.filter(function (x) { return x.id === id; })[0];
    if (!j || j.done) return false;
    seen[id] = true; return true;
  }).slice(0, 3);
}
export function validVault(a) { return (a && typeof a === "object" && isISO(a.at) && (a.why === "done" || a.why === "removed")) ? { at: a.at, why: a.why } : null; }
// A real calendar date. The last day of February plus two parses in some browsers but is refused here.
export function isISO(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  var ms = Date.parse(s);
  return !isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === s;
}
// Burndown history: { "<ISO day>": [tasks in scope, tasks still open] }.
// Malformed entries are dropped; the newest 1000 are kept.
function cleanHist(v) {
  var out = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  Object.keys(v).sort().slice(-1000).forEach(function (k) {
    var e = v[k];
    if (isISO(k) && Array.isArray(e) && typeof e[0] === "number" && typeof e[1] === "number" && e[0] >= 0 && e[0] <= 5000 && e[1] >= 0 && e[1] <= e[0]) out[k] = [Math.round(e[0]), Math.round(e[1])];
  });
  return out;
}
// A slip's undo snapshot: each affected task's prior block number, so Undo can restore it exactly.
function cleanSlip(v) {
  if (!v || typeof v !== "object" || typeof v.days !== "number" || !Array.isArray(v.snap)) return null;
  var snap = v.snap.slice(0, 500).filter(function (s) { return s && typeof s.id === "string" && typeof s.block === "number" && s.block >= 0 && s.block <= 5000; }).map(function (s) { return { id: S(s.id, 40), block: Math.round(s.block), start: isISO(s.start) ? s.start : "", due: isISO(s.due) ? s.due : "" }; });
  if (!snap.length) return null;
  return { days: Math.round(v.days) || 0, snap: snap };
}
function validPin(p) { return !!p && typeof p.x === "number" && typeof p.y === "number" && typeof p.bend === "number" && Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1 && p.bend >= 20 && p.bend <= 80; }
export function normalize(s) {
  var d = defaults();
  if (!s || typeof s !== "object") return d;
  if (isISO(s.start)) d.start = s.start;
  if (typeof s.days === "number" && s.days >= 1 && s.days <= 30) d.days = Math.round(s.days);
  // Quests used to be called Projects; read whichever old or new field name is present.
  var rawQuests = Array.isArray(s.quests) ? s.quests : s.projects;
  if (Array.isArray(rawQuests)) {
    d.quests = rawQuests.filter(function (x) { return x && typeof x.id === "string"; }).map(function (x) {
      // `note` and `notes` used to be separate fields; fold a saved `note` into the front of `notes`.
      var oldNote = S(x.note, 10000), body = S(x.notes, 10000);
      // Old saved data may have `mult` (a multiplier on the global block length) instead of its own day count.
      var days = (typeof x.days === "number" && x.days >= 1 && x.days <= 90) ? Math.round(x.days)
        : (typeof x.mult === "number" && x.mult >= 0.25 && x.mult <= 5) ? Math.max(1, Math.round(d.days * x.mult)) : d.days;
      var linked = Array.isArray(x.linkedQuestIds) ? x.linkedQuestIds : x.linkedProjectIds;
      // Old saves set a demoted quest's links aside here; they are turned back into real links below.
      var saved = Array.isArray(x.savedLinkIds) ? x.savedLinkIds : null;
      var xc = x.client && typeof x.client === "object" ? x.client : {};
      return {
        id: S(x.id, 40), name: S(x.name, 120),
        // A short-lived build had a Pending state (an Active quest with started: false); it is a Candidate now.
        status: x.status === "active" && x.started === false ? "candidate" : (x.status === "active" || x.status === "candidate" || x.status === "complete") ? x.status : "candidate",
        start: isISO(x.start) ? x.start : "", days: days,
        due: isISO(x.due) ? x.due : "",
        notes: (oldNote && body ? oldNote + "\n\n" + body : oldNote || body).slice(0, 10000), vault: validVault(x.vault || x.arch), hist: cleanHist(x.hist),
        lastSlip: cleanSlip(x.lastSlip),
        // Set aside by completionDialog()'s auto-unpin so Reopen can restore it.
        wasPinned: x.wasPinned === true,
        // A view choice per list: hide the resolved rows on this quest's page.
        hideDone: { tasks: !!(x.hideDone && x.hideDone.tasks === true), issues: !!(x.hideDone && x.hideDone.issues === true) },
        touched: isISO(x.touched) ? x.touched : "", sig: S(x.sig, 20), guild: guildTag(x.guild), by: S(x.by, 64),
        // Validated below, once every quest's real id is known.
        linkedQuestIds: Array.isArray(linked) ? linked.filter(function (id) { return typeof id === "string"; }).slice(0, 60) : [],
        savedLinkIds: saved ? saved.filter(function (id) { return typeof id === "string"; }).slice(0, 60) : null,
        client: { org: S(xc.org, 200), poc: S(xc.poc, 200), phone: S(xc.phone, 200), email: S(xc.email, 200), address: S(xc.address, 500), website: S(xc.website, 200), coin: (typeof xc.coin === "number" && xc.coin > 0 && xc.coin <= 999999.99) ? Math.round(xc.coin * 100) / 100 : "", per: (xc.per === "Hour" || xc.per === "Quest") ? xc.per : "Hour" }
      };
    });
  }
  // Links stay within one guild, since a guild's members can't see another guild's quests.
  var questIds = {}, questGuild = {}; d.quests.forEach(function (p) { questIds[p.id] = true; questGuild[p.id] = p.guild; });
  d.quests.forEach(function (p) {
    p.linkedQuestIds = p.linkedQuestIds.filter(function (id) { return id !== p.id && questIds[id] && questGuild[id] === p.guild; });
  });
  // A demoted quest used to keep its links in savedLinkIds; they are ordinary links now, on both sides.
  var byId = {}; d.quests.forEach(function (p) { byId[p.id] = p; });
  d.quests.forEach(function (p) {
    (p.savedLinkIds || []).forEach(function (id) {
      var o = byId[id];
      if (!o || o === p) return;
      if (p.linkedQuestIds.indexOf(id) < 0 && p.linkedQuestIds.length < 60) p.linkedQuestIds.push(id);
      if (o.linkedQuestIds.indexOf(p.id) < 0 && o.linkedQuestIds.length < 60) o.linkedQuestIds.push(p.id);
    });
    delete p.savedLinkIds;
  });
  if (Array.isArray(s.tasks)) {
    var ts = [];
    s.tasks.forEach(function (t) {
      if (!t || typeof t !== "object" || typeof t.id !== "string") return;
      // A task's questId must match a real quest, or (for the "Next quest"
      // placeholder only) be null/absent; an orphaned questId drops the task.
      var rawId = typeof t.questId === "string" ? t.questId : t.projectId;
      var pid = (typeof rawId === "string" && questIds[rawId]) ? rawId : null;
      if (!pid || t.isNext) return; // the old "choose the next quest" placeholder task is dropped
      var steps = [];
      if (Array.isArray(t.steps)) t.steps.forEach(function (x) {
        if (x && typeof x.id === "string") steps.push({ id: S(x.id, 40), text: S(x.text, 300), done: x.done === true, launch: x.launch === true });
      });
      var b = typeof t.block === "number" ? Math.round(t.block) : 1;
      b = Math.min(5000, Math.max(0, b));
      // Only a due date schedules a task, and a start after its due date is dropped.
      // The block is re-derived from the due date on the next change (syncTaskBlocks).
      var tdue = b > 0 && isISO(t.due) ? t.due : "", tstart = isISO(t.start) ? t.start : "";
      if (tstart && tdue && tstart > tdue) tstart = "";
      var test = typeof t.est === "number" && t.est > 0 && t.est <= 9999 ? Math.round(t.est * 100) / 100 : 0;
      // A task with a launch-flagged step becomes a launch task, so an old checklist is not emptied.
      var wasStepLaunch = Array.isArray(t.steps) && t.steps.some(function (x) { return x && x.launch === true; });
      ts.push({
        id: S(t.id, 40), block: b, questId: pid, what: S(t.what, 400), done: S(t.done, 200) === "It’s finished" ? "" : S(t.done, 200), start: tstart, due: tdue, est: test, added: b > 0 && isISO(t.added) ? t.added : "",
        status: STATUSES.indexOf(t.status) >= 0 || (t.status === UNPURSUED && t.issue === true) ? t.status : "Not started", notes: S(t.notes, 10000), steps: steps,
        custom: t.custom === true, launch: t.launch === true || wasStepLaunch, issue: t.issue === true,
        // A milestone needs a real due date to plot on the chart -- a Backlog
        // task (block 0) can never be one, even if saved data says otherwise.
        milestone: t.milestone === true && b > 0 && t.issue !== true, assignees: cleanAssignees(t.assignees),
        vault: validVault(t.vault || t.arch), doneAt: isISO(t.doneAt) ? t.doneAt : ""
      });
    });
    d.tasks = ts;
  }
  d.hist = cleanHist(s.hist);
  // Every step id, vaulted tasks included, so a decision's step link must point at something real.
  // Vaulted steps count, or a vaulted quest loses its decisions on reload.
  var liveStepIds = {};
  d.tasks.forEach(function (t) { t.steps.forEach(function (x) { liveStepIds[x.id] = true; }); });
  // Decisions require a real step link; one with no step, or a step that
  // doesn't exist, is dropped rather than kept unrenderable.
  if (Array.isArray(s.decisions)) {
    d.decisions = s.decisions.filter(function (x) {
      return x && typeof x.id === "string" && typeof x.step === "string" && liveStepIds[x.step];
    }).map(function (x) { return { id: S(x.id, 40), q: S(x.q, 300), a: S(x.a, 1000), step: S(x.step, 40) }; });
  }
  // The Workshop array used to be called `parked`; read whichever is present.
  var rawWorkshop = Array.isArray(s.workshop) ? s.workshop : s.parked;
  if (Array.isArray(rawWorkshop)) d.workshop = rawWorkshop.filter(function (x) { return x && typeof x.id === "string"; }).map(function (x) { return { id: S(x.id, 40), text: S(x.text, 200), note: S(x.note, 10000), created: isISO(x.created) ? x.created : "", pin: validPin(x.pin) ? { x: x.pin.x, y: x.pin.y, bend: Math.round(x.pin.bend) } : newPin(), vault: validVault(x.vault || x.arch) }; });
  // A save from before Odd jobs existed gets an empty list, not the sample jobs.
  d.jobs = Array.isArray(s.jobs) ? s.jobs.filter(function (x) { return x && typeof x.id === "string"; }).slice(0, 2000).map(function (x) { return { id: S(x.id, 40), text: S(x.text, 200), done: x.done === true, due: isISO(x.due) ? x.due : "" }; }) : [];
  // The errands hand: ids of open errands, no duplicates, at most three, in display order.
  d.hand = cleanHand(s.hand, d.jobs);
  d.bin = cleanBin(s.bin);
  d.guildMeta = cleanGuildMeta(s.guildMeta);
  if (s.settings && typeof s.settings === "object") {
    if (["auto", "light", "dark"].indexOf(s.settings.theme) >= 0) d.settings.theme = s.settings.theme;
    if (["us", "intl", "mdy", "dmy", "iso"].indexOf(s.settings.dateFormat) >= 0) d.settings.dateFormat = s.settings.dateFormat;
    if (s.settings.coinFormat === "us" || s.settings.coinFormat === "eu") d.settings.coinFormat = s.settings.coinFormat;
    if (["Block", "Sprint", "Iteration", "Phase", "Week"].indexOf(s.settings.blockWord) >= 0) d.settings.blockWord = s.settings.blockWord;
    if (typeof s.settings.hideWelcome === "boolean") d.settings.hideWelcome = s.settings.hideWelcome;
    if (typeof s.settings.showSplash === "boolean") d.settings.showSplash = s.settings.showSplash;
    if (typeof s.settings.animatedBurndown === "boolean") d.settings.animatedBurndown = s.settings.animatedBurndown;
    if (typeof s.settings.animatedReroll === "boolean") d.settings.animatedReroll = s.settings.animatedReroll;
    if (isISO(s.settings.lastBackup)) d.settings.lastBackup = s.settings.lastBackup;
    if (isISO(s.settings.since)) d.settings.since = s.settings.since;
    // The Vault's old auto-delete (vaultPurgeDays, earlier archivePurgeDays) carries over as the Bin's; Never becomes 90.
    if (BIN_DAYS.indexOf(s.settings.binDays) >= 0) d.settings.binDays = s.settings.binDays;
    else {
      var rawPurge = typeof s.settings.vaultPurgeDays === "number" ? s.settings.vaultPurgeDays : s.settings.archivePurgeDays;
      if (rawPurge === 0) d.settings.binDays = 90;
      else if (BIN_DAYS.indexOf(rawPurge) >= 0) d.settings.binDays = rawPurge;
    }
    // A person's Organization for each shared guild, set on the Calling card while that guild is open.
    if (s.settings.guildOrgs && typeof s.settings.guildOrgs === "object") Object.keys(s.settings.guildOrgs).slice(0, 400).forEach(function (g) {
      if (guildTag(g) && typeof s.settings.guildOrgs[g] === "string") d.settings.guildOrgs[g] = S(s.settings.guildOrgs[g], 200);
    });
    // Shared vaulted quests this person has hidden from their own Vault.
    if (Array.isArray(s.settings.hiddenQuests)) d.settings.hiddenQuests = s.settings.hiddenQuests.filter(function (id) { return typeof id === "string" && id.length <= 40; }).slice(0, 2000);
    if (s.settings.contact && typeof s.settings.contact === "object") {
      var c = s.settings.contact;
      d.settings.contact = { name: S(c.name, 200), company: S(c.company, 200), phone: S(c.phone, 200), email: S(c.email, 200), address: S(c.address, 500), website: S(c.website, 200) };
    }
    // A data: URI, capped well above the 300 KB upload limit for base64 overhead; anything else is dropped, not truncated.
    d.settings.brandmark = validBrandmark(s.settings.brandmark);
    if ([0, 2, 3, 4, 5].indexOf(s.settings.wipLimit) >= 0) d.settings.wipLimit = s.settings.wipLimit;
    if ([0, 7, 14, 30, 60].indexOf(s.settings.dustDays) >= 0) d.settings.dustDays = s.settings.dustDays;
    if (typeof s.settings.audio === "boolean") d.settings.audio = s.settings.audio;
    if (typeof s.settings.completionFx === "boolean") d.settings.completionFx = s.settings.completionFx;
    if (typeof s.settings.hideDoneErrands === "boolean") d.settings.hideDoneErrands = s.settings.hideDoneErrands;
    if (typeof s.settings.hideDoneTasks === "boolean") d.settings.hideDoneTasks = s.settings.hideDoneTasks;
    if (typeof s.settings.hideBacklog === "boolean") d.settings.hideBacklog = s.settings.hideBacklog;
    if (isDialCode(s.settings.dialCode)) d.settings.dialCode = s.settings.dialCode;
    if (typeof s.settings.dismissedUpdateVersion === "string") d.settings.dismissedUpdateVersion = S(s.settings.dismissedUpdateVersion, 20);
    if (typeof s.settings.seenVersion === "string") d.settings.seenVersion = S(s.settings.seenVersion, 20);
    // Validated on load, not trusted blindly -- a stale saved bucket (from before an
    // AFFIRMATIONS edit) could hold out-of-range or duplicate indices.
    if (Array.isArray(s.settings.affirmationBucket)) {
      var seen = {};
      d.settings.affirmationBucket = s.settings.affirmationBucket.filter(function (n) {
        return typeof n === "number" && n >= 0 && n < 500 && !seen[n] && (seen[n] = true);
      });
    }
  }
  // Pins used to route to a quest's page via "proj:" + id; migrate any saved
  // pin to "quest:" + id so an old sidebar pin keeps working after the rename.
  var candidateKeys = {}; /* a Candidate cannot be pinned */ d.quests.forEach(function (p) { if (p.status === "candidate") candidateKeys["quest:" + p.id] = true; });
  if (Array.isArray(s.pins)) d.pins = s.pins.filter(function (k) { return typeof k === "string" && k.length < 130; }).map(function (k) { return k.indexOf("proj:") === 0 ? "quest:" + k.slice(5) : k; }).filter(function (k) { return !candidateKeys[k]; }).slice(0, 30);
  return d;
}
// Storage adapter: localStorage is synchronous and always available; Claude's
// db capability is async and may resolve null, which falls back to localStorage identically either way.
var dbPromise = null;
function getDb() {
  if (dbPromise) return dbPromise;
  dbPromise = inClaude()
    ? window.claude.use("db").catch(function () { return null; })
    : Promise.resolve(null);
  return dbPromise;
}

// One write in flight at a time (the db capability's contract); a burst
// of saves coalesces into the running write plus exactly one more carrying the latest state.
var dbWriteInFlight = null, dbWritePending = false, dbFails = 0, dbTimer = null;
// The brandmark has its own db document, so a logo cannot push the state document past the db's size limit.
// dbBrandmark is what the db is known to hold.
var dbBrandmark = "";
function validBrandmark(v) { return typeof v === "string" && /^data:image\//.test(v) && v.length <= 500000 ? v : ""; }
// Says once per session that a save failed, since nothing else would show it.
var saveWarned = false;
function warnSaveFailed(where) {
  if (saveWarned) return;
  saveWarned = true;
  notify("Sidequest couldn’t save to " + where + ". Save a backup from Options so nothing is lost.", null, "problem");
}
// Nothing is written to the db until it has been read once, or an empty
// device would overwrite real data with its own sample data.
var dbReadDone = false, dbLoadTries = 0;
function dbSave(rawState) {
  if (!dbReadDone || dbWriteInFlight) { dbWritePending = true; return; }
  getDb().then(function (db) {
    if (!db) return; // no db in this view: localStorage (below) is already the real save
    var mark = rawState.settings.brandmark || "";
    var slim = Object.assign({}, rawState, { settings: Object.assign({}, rawState.settings, { brandmark: "" }) });
    var writes = [db.doc("state/main").set({ json: JSON.stringify(slim), savedAt: localSavedAt })];
    // A brandmark the db refuses is not retried on every save; the rest of the data still syncs.
    if (mark !== dbBrandmark) writes.push(db.doc("meta/brandmark").set({ data: mark }).then(function () { dbBrandmark = mark; }, function () {
      dbBrandmark = mark;
      if (mark) notify("Your brandmark couldn’t be saved to your account. Add a smaller image in Options.", null, "problem");
    }));
    dbWriteInFlight = Promise.all(writes)
      // One failure may be passing and the next change retries; a second in a row is reported.
      .then(function () { dbFails = 0; }, function () { if (++dbFails >= 2) warnSaveFailed("your account"); })
      .then(function () {
        dbWriteInFlight = null;
        if (dbWritePending) { dbWritePending = false; dbSave(state); }
      });
  });
}

// Set while this device is signed in (by session.js, which the single-file build leaves out).
export var ACCOUNT_KEY = "sidequest-account";
export function accountMarker() {
  try { var v = JSON.parse(window.localStorage.getItem(ACCOUNT_KEY) || "null"); return v && typeof v.userId === "string" ? v : null; } catch (e) { return null; }
}
// Whose copy sign-out left here. Replacing the data clears it, and the result puts it back.
export var KEPT_KEY = "sidequest-kept-copy";
export function forgetKeptCopy() {
  var raw = null;
  try { raw = window.localStorage.getItem(KEPT_KEY); window.localStorage.removeItem(KEPT_KEY); } catch (e) { /* ignore */ }
  return function () { if (raw) { try { window.localStorage.setItem(KEPT_KEY, raw); } catch (e) { /* no room */ } } };
}
// Signed in, saves wait until the guild copies have loaded, so sample data at boot is never uploaded.
var holdSaves = accountMarker() !== null, syncSave = null;
export function savesHeld() { return holdSaves; }
export function useSyncSave(fn) { syncSave = fn; holdSaves = false; }
export function stopSyncSave() { syncSave = null; holdSaves = false; }

export function load() {
  var raw = null;
  try {
    raw = window.localStorage.getItem(KEY2);
    if (raw) return normalize(JSON.parse(raw));
  } catch (e) {
    // An unreadable save is copied aside before the defaults replace it, so it can be recovered by hand.
    if (raw) { try { window.localStorage.setItem(KEY2 + "-unreadable", raw); } catch (e2) { /* no room */ } }
  }
  return defaults();
}
export var state = load();
// When this device's data last really changed, kept beside the state (not in
// it) so a fresh device's stamp can never look newer than the db's.
var SAVED_AT_KEY = KEY2 + "-saved-at";
function readSavedAt() { try { return window.localStorage.getItem(SAVED_AT_KEY) || ""; } catch (e) { return ""; } }
var bootSavedAt = readSavedAt(), localSavedAt = bootSavedAt, savesSeen = 0, editedAfterBoot = false;
function writeLocal(json, stamp) {
  try { window.localStorage.setItem(KEY2, json); window.localStorage.setItem(SAVED_AT_KEY, stamp); return true; } catch (e) { return false; }
}
export function setState(newState) { state = newState; }
// The Calling card for guild `g`: in a shared guild, Organization starts as the guild's name until changed.
export function callingCard(g) {
  var c = Object.assign({}, state.settings.contact);
  if (g) { var o = state.settings.guildOrgs[g]; c.company = typeof o === "string" ? o : guildNameOf(g); }
  return c;
}
// Signed in, a restored backup or a fresh start replaces only the personal guild; shared guilds carry over,
// since dropping them here would delete their quests for every member.
export function withSharedGuilds(next) {
  if (!guildsOn()) return next;
  var keepQ = {}, mine = {}, steps = {};
  state.quests.forEach(function (p) { if (p.guild) keepQ[p.id] = true; });
  next.quests = next.quests.filter(function (p) { return !p.guild; });
  next.quests.forEach(function (p) { mine[p.id] = true; });
  next.tasks = next.tasks.filter(function (t) { return mine[t.questId] || !keepQ[t.questId]; });
  var sharedTasks = state.tasks.filter(function (t) { return keepQ[t.questId]; });
  sharedTasks.forEach(function (t) { t.steps.forEach(function (x) { steps[x.id] = true; }); });
  next.quests = next.quests.concat(state.quests.filter(function (p) { return keepQ[p.id]; }));
  next.tasks = next.tasks.concat(sharedTasks);
  next.decisions = next.decisions.filter(function (d) { return !steps[d.step]; }).concat(state.decisions.filter(function (d) { return steps[d.step]; }));
  next.bin = next.bin.filter(function (e) { return !e.guild; }).concat(state.bin.filter(function (e) { return e.guild; }));
  next.guildMeta = state.guildMeta;
  return next;
}
// True when nothing here is the person's own: no records, or only the sample records (edited or not).
export function isSampleOrBlank(s) {
  var d = sampleData(), known = {};
  ["quests", "tasks", "workshop", "jobs", "decisions"].forEach(function (k) { (d[k] || []).forEach(function (x) { known[k + ":" + x.id] = true; }); });
  return ["quests", "tasks", "workshop", "jobs", "decisions"].every(function (k) {
    return (s[k] || []).every(function (x) { return known[k + ":" + x.id]; });
  });
}
// A new phone field starts on the country code last chosen in any phone field.
setPhoneMemory(function () { return state.settings.dialCode; }, function (c) { state.settings.dialCode = c; save(); });
// Sends a held-back db write now (the page is being hidden or closed).
function flushDbSave() { if (dbTimer) { clearTimeout(dbTimer); dbTimer = null; dbSave(state); } }
if (typeof window !== "undefined" && window.addEventListener) {
  window.addEventListener("pagehide", flushDbSave);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") flushDbSave(); });
}
// `typing` marks a save made on every keystroke: the db write waits for a pause, since it sends the whole document.
export function save(typing) {
  if (holdSaves) return;
  if (syncSave) { syncSave(state, typing === true); return; }
  var json = JSON.stringify(state), prev = null;
  try { prev = window.localStorage.getItem(KEY2); } catch (e) { prev = null; }
  var changed = json !== prev;
  if (changed || !localSavedAt) localSavedAt = new Date().toISOString(); // only a real change moves the stamp
  if (changed && savesSeen > 0) editedAfterBoot = true; // the first save comes from boot, not an edit
  savesSeen++;
  // A hosted copy saves to its db, so a missing local store only matters when there is no db.
  if (!writeLocal(json, localSavedAt)) getDb().then(function (db) { if (!db) warnSaveFailed("this browser"); });
  if (dbTimer) { clearTimeout(dbTimer); dbTimer = null; }
  if (typing === true) dbTimer = setTimeout(function () { dbTimer = null; dbSave(state); }, 800);
  else dbSave(state);
}

// Runs once at boot, after the initial paint. Swaps in the db's state if
// available and newer, and resolves true when the caller should re-render.
export function loadFromDbIfAvailable() {
  return getDb().then(function (db) {
    if (!db) { dbReadDone = true; dbWritePending = false; return false; }
    return Promise.all([db.doc("state/main").get(), db.doc("meta/brandmark").get()]).then(function (snaps) {
      var snap = snaps[0], markData = snaps[1].exists ? snaps[1].data() : null;
      var hasMark = !!markData && typeof markData.data === "string";
      dbBrandmark = hasMark ? validBrandmark(markData.data) : "";
      var data = snap.exists ? snap.data() : null, parsed = null;
      // A document that exists but cannot be parsed is treated as unreadable, never overwritten.
      if (data && typeof data.json === "string") parsed = JSON.parse(data.json);
      dbReadDone = true; dbWritePending = false;
      if (!parsed) { dbSave(state); return false; } // the db holds nothing yet: this device's data seeds it
      var dbAt = typeof data.savedAt === "string" ? data.savedAt : "";
      var mine = editedAfterBoot ? localSavedAt : bootSavedAt; // edits since boot (a retry after a failed read) count
      // Newest save wins. This device's writes to the db can fail while it still saves locally,
      // so a newer local copy is kept and pushed up rather than replaced by the db's older one.
      if (mine && dbAt && mine > dbAt) { dbSave(state); return false; }
      if (mine && mine === dbAt) return false; // the very same save: nothing to do
      state = normalize(parsed);
      // A document saved before the brandmark moved out still carries it inline.
      if (hasMark) state.settings.brandmark = dbBrandmark;
      localSavedAt = dbAt || localSavedAt;
      writeLocal(JSON.stringify(state), localSavedAt); // so the save that follows sees no change
      return true;
    }).catch(function () {
      // Could not read it, so what it holds is unknown: stay local-only and try again shortly.
      if (dbLoadTries++ < 3) setTimeout(function () { loadFromDbIfAvailable().then(function (swapped) { if (swapped) { autoVault(); purgeBin(); save(); renderAll(); } }); }, 2500 * dbLoadTries);
      return false;
    });
  });
}

// Plain "x.y.z" compare, each part numeric. Returns true only when b is
// strictly newer than a; a malformed string on either side is treated as not-newer.
function isNewerVersion(a, b) {
  var pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number);
  if (pa.length !== 3 || pb.length !== 3 || pa.some(isNaN) || pb.some(isNaN)) return false;
  for (var i = 0; i < 3; i++) { if (pb[i] > pa[i]) return true; if (pb[i] < pa[i]) return false; }
  return false;
}
// The single-file build attached to a GitHub release; the tag is v plus the version.
export function releaseFileUrl(version) { return "https://github.com/timsamoff/sidequest/releases/download/v" + version + "/sidequest.html"; }
var SIDEQUEST_RELEASES_URL = "https://api.github.com/repos/timsamoff/sidequest/releases?per_page=1";
// The single-file build has no manifest link (the build strips it); the web app does and never needs an update notice.
function isSingleFileBuild() { return typeof document !== "undefined" && !document.querySelector('link[rel=manifest]'); }
// Reads the newest GitHub release tag, prereleases included. Resolves null on any failure.
function fetchPublishedVersion() {
  try {
    if (typeof fetch !== "function" || !isSingleFileBuild()) return Promise.resolve(null);
    return fetch(SIDEQUEST_RELEASES_URL).then(function (r) {
      return r.ok ? r.json() : null;
    }).then(function (list) {
      var m = /^v?(\d+\.\d+\.\d+)$/.exec(list && list[0] && typeof list[0].tag_name === "string" ? list[0].tag_name : "");
      return m && isNewerVersion(APP_VERSION, m[1]) ? m[1] : null;
    }).catch(function () { return null; });
  } catch (e) { return Promise.resolve(null); }
}
// Reads the db version stamp (doc meta/version), kept outside state/main so save() cannot overwrite it. Resolves null without a db.
function fetchStampVersion() {
  return getDb().then(function (db) {
    if (!db) return null;
    return db.doc("meta/version").get().then(function (snap) {
      var data = snap.exists ? snap.data() : null;
      var latest = data && typeof data.latest === "string" ? data.latest : null;
      return latest && isNewerVersion(APP_VERSION, latest) ? latest : null;
    }).catch(function () { return null; });
  }).catch(function () { return null; });
}
// The newer of the db stamp and the latest release's version, or null. Never rejects.
export function checkForAppUpdate() {
  return Promise.all([fetchStampVersion(), fetchPublishedVersion()]).then(function (v) {
    if (v[0] && v[1]) return isNewerVersion(v[0], v[1]) ? v[1] : v[0];
    return v[0] || v[1] || null;
  }).catch(function () { return null; });
}

export var ui = { view: "today", sel: null, detail: false, query: "", prev: "today", searchVault: true, questOpen: {}, sectionOpen: {}, keepShown: {} };

// Stamps a task's completion date when it becomes Done, clears it if reopened, and returns how many it stamped.
// Never moves anything to the Vault itself -- only Quests and Ideas do that.
export function autoVault() {
  var fresh = 0;
  state.tasks.forEach(function (t) {
    if (t.status !== "Completed") { t.doneAt = ""; return; }
    if (!t.doneAt) { t.doneAt = iso(TODAY); fresh++; }
  });
  return fresh;
}
export function removeLinksTo(ids) {
  state.quests.forEach(function (q) { q.linkedQuestIds = q.linkedQuestIds.filter(function (id) { return ids.indexOf(id) < 0; }); });
}
// Removes every task of the given quests, and the decisions on those tasks' steps.
export function removeQuestTasks(ids) {
  var steps = {};
  state.tasks.forEach(function (t) { if (ids.indexOf(t.questId) >= 0) t.steps.forEach(function (s) { steps[s.id] = true; }); });
  state.tasks = state.tasks.filter(function (t) { return ids.indexOf(t.questId) < 0; });
  state.decisions = state.decisions.filter(function (d) { return !steps[d.step]; });
}
// Removes Bin entries past their guild's Bin duration at boot; the Vault never purges. A shared guild's Bin
// is its Guildmaster's, so only their devices clear it.
export function purgeBin() {
  state.bin = state.bin.filter(function (e) { return !leadsGuild(e.guild) || parseISO(e.at) >= TODAY - guildValues(e.guild).binDays * DAY; });
}
// Shuffled-bucket picker: no quote repeats until every one has shown. `count` is the live AFFIRMATIONS.length.
export function nextAffirmationIndex(count) {
  var bucket = state.settings.affirmationBucket;
  if (!bucket || bucket.length === 0 || bucket.some(function (n) { return n >= count; })) {
    bucket = [];
    for (var i = 0; i < count; i++) bucket.push(i);
    for (var j = bucket.length - 1; j > 0; j--) {
      var k = Math.floor(Math.random() * (j + 1));
      var tmp = bucket[j]; bucket[j] = bucket[k]; bucket[k] = tmp;
    }
  }
  var next = bucket.pop();
  state.settings.affirmationBucket = bucket;
  // Persisted at once, but without moving the sync stamp or touching the db: otherwise a
  // reload with no edits re-reads the old bucket and pops the same quote again.
  try { window.localStorage.setItem(KEY2, JSON.stringify(state)); } catch (e) { /* ignore */ }
  return next;
}
// Hosted copies keep the bucket in a separate db document, so a draw never moves the sync stamp.
// Resolves a quote index; with no db (or a slow one) it is the plain local draw above.
export function pickAffirmation(count) {
  return new Promise(function (resolve) {
    var settled = false, timer = null, home = window;
    // A page that was swapped out (a test harness) must not draw into the new page's storage.
    function draw() { return window === home ? nextAffirmationIndex(count) : 0; }
    function finish(n) { if (settled) return; settled = true; if (timer) clearTimeout(timer); resolve(n); }
    timer = setTimeout(function () { if (!settled) finish(draw()); }, 1500);
    getDb().then(function (db) {
      if (settled) return;
      if (!db) { finish(draw()); return; }
      return db.doc("meta/quotes").get().then(function (snap) {
        if (settled || window !== home) return;
        var data = snap.exists ? snap.data() : null;
        if (data && Array.isArray(data.bucket)) {
          var seen = {};
          state.settings.affirmationBucket = data.bucket.filter(function (n) {
            if (typeof n !== "number" || n % 1 !== 0 || n < 0 || n >= count || seen[n]) return false;
            seen[n] = true; return true;
          });
        }
        finish(draw());
        try { db.doc("meta/quotes").set({ bucket: state.settings.affirmationBucket }).catch(function () { /* ignore */ }); } catch (e) { /* ignore */ }
      });
    }).catch(function () { finish(draw()); });
  });
}
// Stamps a quest as touched today when its own record or its tasks differ from the last saved copy (history and slip-undo data do not count).
function touchQuests() {
  var today = iso(TODAY);
  state.quests.forEach(function (q) {
    if (q.vault) return;
    var rest = {}; Object.keys(q).forEach(function (k) { if (k !== "touched" && k !== "sig" && k !== "hist" && k !== "lastSlip" && k !== "justReopened" && k !== "hideDone") rest[k] = q[k]; });
    var text = JSON.stringify([rest, state.tasks.filter(function (t) { return t.questId === q.id; })]), h = 5381;
    for (var i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
    var sig = h.toString(36);
    if (!q.touched || (q.sig && q.sig !== sig)) q.touched = today;
    q.sig = sig;
  });
}
// Every finished task dings, at half volume so it stays subtle.
var TASK_SFX = "../assets/sfx/completeTask.mp3";
export function changed() {
  state.hand = cleanHand(state.hand, state.jobs);
  var fresh = autoVault();
  if (fresh && state.settings.audio) playSfx(TASK_SFX, 0.5);
  syncTaskBlocks(); sweepQuestCompletion();
  touchQuests(); recordHistory(); recordQuestHistory(); save(); renderAll();
}

