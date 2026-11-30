// Sync for signed-in use: turns state into a guild document, finds what changed since the last save, and
// keeps a guild's copy current over its WebSocket. Left out of the single-file build, which stays local-only.

export var SYNC_PROTO = 1;
// State list fields and the collection each one is stored as on the server.
export var COLLS = { quests: "quests", tasks: "tasks", decisions: "decisions", workshop: "ideas", bin: "bin", jobs: "errands" };
// Collections that follow the person (ideas included), so they are only ever written to the personal guild.
export var PERSONAL_COLLS = ["errands", "ideas", "files"];
export var GUILD_SETTINGS = ["blockWord", "wipLimit", "binDays"];
// Settings that belong to one device and never sync.
export var DEVICE_SETTINGS = ["theme", "lastBackup", "since", "dismissedUpdateVersion", "seenVersion", "affirmationBucket"];
var PUSH_MAX = 200, PUSH_BYTES = 900000, PING_MS = 50000, BACKOFF_MAX = 30000;

function plain(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

export function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  var ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (var i = 0; i < ka.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(b, ka[i]) || !deepEqual(a[ka[i]], b[ka[i]])) return false;
  }
  return true;
}

// The document one guild holds for this state. `personal` adds errands, the hand, pins, and person settings.
export function docFromState(s, personal) {
  var colls = {}, gs = {};
  Object.keys(COLLS).forEach(function (k) {
    if (personal || PERSONAL_COLLS.indexOf(COLLS[k]) < 0) colls[COLLS[k]] = Array.isArray(s[k]) ? s[k] : [];
  });
  GUILD_SETTINGS.forEach(function (k) { gs[k] = s.settings[k]; });
  var root = { guild: { start: s.start, days: s.days, hist: s.hist || {}, settings: gs } };
  if (personal) {
    var me = {};
    Object.keys(s.settings).forEach(function (k) {
      if (GUILD_SETTINGS.indexOf(k) < 0 && DEVICE_SETTINGS.indexOf(k) < 0 && k !== "brandmark") me[k] = s.settings[k];
    });
    root.me = { hand: s.hand || [], pins: s.pins || [], settings: me };
    // The brandmark gets its own record, since an image would crowd the root past its size limit.
    colls.files = s.settings.brandmark ? [{ id: "brandmark", data: s.settings.brandmark }] : [];
  }
  return clone({ root: root, colls: colls });
}

// Builds raw state from a guild document; `local` supplies the device settings. The caller runs normalize().
export function stateFromDoc(doc, local) {
  var root = doc.root || {}, g = root.guild || {}, me = root.me || {}, colls = doc.colls || {};
  var settings = {};
  DEVICE_SETTINGS.forEach(function (k) { if (local && local.settings && local.settings[k] !== undefined) settings[k] = local.settings[k]; });
  Object.assign(settings, me.settings || {}, g.settings || {});
  var files = colls.files || [], mark = files.filter(function (f) { return f.id === "brandmark"; })[0];
  settings.brandmark = mark ? mark.data : "";
  var s = { v: 5, start: g.start, days: g.days, hist: g.hist || {}, hand: me.hand || [], pins: me.pins || [], settings: settings };
  Object.keys(COLLS).forEach(function (k) { s[k] = colls[COLLS[k]] || []; });
  return clone(s);
}

// Which guild each record belongs to: quests by tag, tasks by quest, decisions by the task holding their step.
function guildIndex(s) {
  var q = {}, t = {}, step = {};
  (s.quests || []).forEach(function (p) { q[p.id] = p.guild || ""; });
  (s.tasks || []).forEach(function (x) {
    t[x.id] = q[x.questId] || "";
    (x.steps || []).forEach(function (st) { step[st.id] = t[x.id]; });
  });
  return { quest: q, task: t, step: step };
}

// Every guild's document from the whole state: "" is the personal guild, then one per id in `ids`.
export function docsFromState(s, ids) {
  var ix = guildIndex(s), out = {};
  function part(g) {
    var sub = Object.assign({}, s, {
      quests: (s.quests || []).filter(function (p) { return (p.guild || "") === g; }),
      tasks: (s.tasks || []).filter(function (x) { return ix.task[x.id] === g; }),
      decisions: (s.decisions || []).filter(function (d) { return (ix.step[d.step] || "") === g; }),
      bin: (s.bin || []).filter(function (e) { return (e.guild || "") === g; })
    });
    if (!g) return docFromState(sub, true);
    var m = (s.guildMeta || {})[g] || {};
    sub.start = m.start; sub.days = m.days; sub.hist = m.hist || {};
    sub.settings = { blockWord: m.blockWord, wipLimit: m.wipLimit, binDays: m.binDays };
    return docFromState(sub, false);
  }
  out[""] = part("");
  (ids || []).forEach(function (g) { if (g) out[g] = part(g); });
  return out;
}

// The whole state from the personal guild's document and each shared guild's; the caller runs normalize().
export function stateFromDocs(personal, shared, local) {
  var s = stateFromDoc(personal || { root: {}, colls: {} }, local);
  s.guildMeta = {};
  Object.keys(shared || {}).forEach(function (g) {
    var p = stateFromDoc(shared[g], null);
    p.quests.forEach(function (q) { q.guild = g; });
    p.bin.forEach(function (e) { e.guild = g; });
    s.quests = s.quests.concat(p.quests);
    s.tasks = s.tasks.concat(p.tasks);
    s.decisions = s.decisions.concat(p.decisions);
    s.bin = s.bin.concat(p.bin);
    s.guildMeta[g] = { start: p.start, days: p.days, hist: p.hist, blockWord: p.settings.blockWord, wipLimit: p.settings.wipLimit, binDays: p.settings.binDays };
  });
  return s;
}

// Adds this device's quests, ideas, and errands to the account's data; a clashing quest name gets (2).
export function mergeDevice(acct, dev) {
  var out = JSON.parse(JSON.stringify(acct)), names = {}, ids = {};
  ["quests", "tasks", "decisions", "workshop", "jobs"].forEach(function (k) { out[k] = out[k] || []; out[k].forEach(function (x) { ids[k + ":" + x.id] = true; }); });
  out.quests.forEach(function (q) { if (!q.guild) names[q.name.trim().toLowerCase()] = true; });
  dev.quests.forEach(function (q) {
    if (ids["quests:" + q.id]) return;
    var n = q.name, i = 1;
    while (names[n.trim().toLowerCase()]) { i++; n = q.name + " (" + i + ")"; }
    names[n.trim().toLowerCase()] = true;
    out.quests.push(Object.assign({}, q, { name: n, guild: "" }));
  });
  ["tasks", "decisions", "workshop", "jobs"].forEach(function (k) { (dev[k] || []).forEach(function (x) { if (!ids[k + ":" + x.id]) out[k].push(x); }); });
  return out;
}

// Longest increasing run of `seq`, returned as the set of its positions; those records keep their place.
function lisPositions(seq) {
  var tails = [], prev = new Array(seq.length);
  for (var i = 0; i < seq.length; i++) {
    var lo = 0, hi = tails.length;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (seq[tails[mid]] < seq[i]) lo = mid + 1; else hi = mid; }
    prev[i] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = i;
  }
  var keep = {}, k = tails.length ? tails[tails.length - 1] : -1;
  while (k >= 0) { keep[k] = true; k = prev[k]; }
  return keep;
}

function diffRoot(prev, next, path, out) {
  Object.keys(prev).forEach(function (k) {
    if (!Object.prototype.hasOwnProperty.call(next, k)) out.push({ type: "unset", path: path.concat(k) });
  });
  Object.keys(next).forEach(function (k) {
    var a = prev[k], b = next[k];
    if (plain(a) && plain(b) && path.length < 6) diffRoot(a, b, path.concat(k), out);
    else if (!deepEqual(a, b)) out.push({ type: "set", path: path.concat(k), value: b });
  });
}

function diffColl(name, prev, next, out) {
  var prevAt = {}, nextHas = {};
  prev.forEach(function (r, i) { if (!(r.id in prevAt)) prevAt[r.id] = i; });
  next.forEach(function (r) { nextHas[r.id] = true; });
  prev.forEach(function (r) { if (!nextHas[r.id]) out.push({ type: "remove", coll: name, id: r.id }); });
  var seen = {}, list = next.filter(function (r) { if (seen[r.id]) return false; seen[r.id] = true; return true; });
  var olds = [], oldPos = [];
  list.forEach(function (r, i) { if (r.id in prevAt) { olds.push(prevAt[r.id]); oldPos.push(i); } });
  var keepIdx = lisPositions(olds), stays = {};
  Object.keys(keepIdx).forEach(function (k) { stays[oldPos[k]] = true; });
  list.forEach(function (r, i) {
    var after = i ? list[i - 1].id : null;
    if (!(r.id in prevAt)) { out.push({ type: "create", coll: name, id: r.id, record: r, after: after }); return; }
    if (!stays[i]) out.push({ type: "move", coll: name, id: r.id, after: after });
    var old = prev[prevAt[r.id]];
    Object.keys(old).forEach(function (f) {
      if (!Object.prototype.hasOwnProperty.call(r, f)) out.push({ type: "unset", coll: name, id: r.id, path: [f] });
    });
    Object.keys(r).forEach(function (f) {
      if (f !== "id" && !deepEqual(old[f], r[f])) out.push({ type: "set", coll: name, id: r.id, path: [f], value: r[f] });
    });
  });
}

// The changes that turn document `prev` into `next`, in an order the server can apply one by one.
export function diffDocs(prev, next) {
  var out = [];
  diffRoot(prev.root || {}, next.root || {}, [], out);
  var pc = prev.colls || {}, nc = next.colls || {};
  var names = Object.keys(nc);
  Object.keys(pc).forEach(function (n) { if (names.indexOf(n) < 0) names.push(n); });
  names.forEach(function (n) { diffColl(n, pc[n] || [], nc[n] || [], out); });
  return clone(out);
}

// Daily burndown points, which a copy records just by being used.
function isHistory(c) {
  if (c.coll == null) return c.path[0] === "guild" && c.path[1] === "hist";
  return c.coll === "quests" && !!c.path && c.path[0] === "hist";
}
function hasEdits(base, copy) { return diffDocs(base, copy).some(function (c) { return !isHistory(c); }); }

// The edits `copy` made since `base`, fitted to the account's document `now`. A record
// deleted there stays deleted, and a new quest with a taken name gets (2).
export function editsSince(base, copy, now) {
  function find(doc, coll, id) { return ((doc.colls || {})[coll] || []).filter(function (r) { return r.id === id; })[0]; }
  var out = [], made = {}, names = {};
  ((now.colls || {}).quests || []).forEach(function (q) { names[q.name.trim().toLowerCase()] = true; });
  diffDocs(base, copy).forEach(function (c) {
    if (c.coll == null) { out.push(c); return; }
    var there = find(now, c.coll, c.id);
    if (c.type === "create" && !there) {
      if (c.coll === "quests") {
        var name = c.record.name, i = 1;
        while (names[name.trim().toLowerCase()]) { i++; name = c.record.name + " (" + i + ")"; }
        names[name.trim().toLowerCase()] = true;
        c.record.name = name;
      }
      made[c.coll + ":" + c.id] = true;
      out.push(c);
      return;
    }
    if (!there) return;
    // Sent before but never confirmed: the record arrived, so only fields that differ are sent.
    if (c.type === "create") {
      Object.keys(c.record).forEach(function (f) {
        if (f !== "id" && !deepEqual(there[f], c.record[f])) out.push({ type: "set", coll: c.coll, id: c.id, path: [f], value: c.record[f] });
      });
      return;
    }
    if (c.type === "move" && c.after && !made[c.coll + ":" + c.after] && !find(now, c.coll, c.after)) return;
    // A quest's history is one field, so only the days this copy changed are laid over it.
    if (c.type === "set" && isHistory(c)) {
      var old = (find(base, c.coll, c.id) || {}).hist || {}, merged = Object.assign({}, there.hist);
      Object.keys(c.value || {}).forEach(function (d) { if (!deepEqual(old[d], c.value[d])) merged[d] = c.value[d]; });
      c.value = merged;
    }
    out.push(c);
  });
  return out;
}

// Which copy a sign-in uses, so one account's data never reaches another. `kept` is sign-out's tag,
// `aside` this account's set-aside copy, and `blank` what a fresh browser holds.
export function signInCopy(userId, local, localDoc, kept, aside, blank) {
  var own = !!kept && kept.userId === userId, other = !!kept && !own;
  var changed = !!kept && !!kept.base && hasEdits(kept.base, localDoc);
  var replay = [];
  if (aside && aside.base) replay.push(aside);
  if (own && changed) replay.push({ base: kept.base, copy: localDoc });
  return {
    device: other ? blank : local,
    // Edits to send to the account, each { base, copy }.
    replay: replay,
    // This account's own copy, so there is nothing to ask. Without its base it is treated as new.
    settled: own && !!kept.base,
    // Another account's copy, stored apart before this sign-in replaces it: one with changes, or one
    // that was only ever on this device.
    setAside: other && (changed || !!kept.local) ? { userId: kept.userId, base: kept.base || null, copy: localDoc } : null,
    // What the server held when this account's copy last synced, or null when it never has.
    anchor: (aside && aside.base) || (own && kept.base) || null
  };
}

function setPath(obj, path, value) {
  var cur = obj;
  for (var i = 0; i < path.length - 1; i++) {
    if (cur[path[i]] === undefined) cur[path[i]] = {};
    if (!plain(cur[path[i]])) return false;
    cur = cur[path[i]];
  }
  cur[path[path.length - 1]] = value;
  return true;
}

function unsetPath(obj, path) {
  var cur = obj;
  for (var i = 0; i < path.length - 1; i++) { if (!plain(cur[path[i]])) return; cur = cur[path[i]]; }
  delete cur[path[path.length - 1]];
}

function placeAt(list, rec, after) {
  if (after === undefined) { list.push(rec); return true; }
  if (after === null) { list.unshift(rec); return true; }
  for (var i = 0; i < list.length; i++) if (list[i].id === after) { list.splice(i + 1, 0, rec); return true; }
  return false;
}

// Applies one change to a document the way the server does. Returns a reason when it cannot, or null.
export function applyChange(doc, c) {
  if (c.coll == null) {
    doc.root = doc.root || {};
    if (c.type === "set") return setPath(doc.root, c.path, clone(c.value)) ? null : "bad_path";
    if (c.type === "unset") { unsetPath(doc.root, c.path); return null; }
    return "bad_change";
  }
  doc.colls = doc.colls || {};
  var list = doc.colls[c.coll] = doc.colls[c.coll] || [];
  var at = -1;
  for (var i = 0; i < list.length; i++) if (list[i].id === c.id) { at = i; break; }
  if (c.type === "create") {
    if (at >= 0) return "exists";
    // A record placed after one deleted elsewhere goes last rather than being lost.
    if (!placeAt(list, clone(c.record), c.after)) list.push(clone(c.record));
    return null;
  }
  if (at < 0) return "gone";
  if (c.type === "remove") { list.splice(at, 1); return null; }
  if (c.type === "move") {
    var rec = list.splice(at, 1)[0];
    if (placeAt(list, rec, c.after)) return null;
    list.splice(at, 0, rec);
    return "gone";
  }
  if (c.type === "set") return setPath(list[at], c.path, clone(c.value)) ? null : "bad_path";
  if (c.type === "unset") { unsetPath(list[at], c.path); return null; }
  return "bad_change";
}

export function newDeviceId() {
  var bytes = new Uint8Array(12);
  window.crypto.getRandomValues(bytes);
  return "d" + Array.from(bytes, function (b) { return b.toString(16).padStart(2, "0"); }).join("");
}

function samePath(a, b) { return a.length === b.length && a.every(function (k, i) { return k === b[i]; }); }
function overlaps(a, b) { var n = Math.min(a.length, b.length); for (var i = 0; i < n; i++) if (a[i] !== b[i]) return false; return true; }

// A free plan's Personal Sidequest: the same calls as a synced guild, with nothing sent. `anchor` is
// the server's copy from its last sync, kept to find the later edits if it syncs again.
export function createLocalCopy(opts) {
  var saved = opts.saved || {};
  var doc = clone(saved.local || { root: {}, colls: {} }), anchor = clone(saved.anchor || null);
  // Resolves once this copy is stored; the caller of save() hears of a failure, edits report it.
  function save() {
    if (!opts.onPersist) return Promise.resolve();
    return Promise.resolve(opts.onPersist({ base: clone({ local: doc, anchor: anchor }), queue: {} }));
  }
  function keep() { save().catch(function (e) { if (opts.onPersistError) opts.onPersistError(e); }); }
  function nothing() {}
  return {
    local: true,
    save: save,
    update: function (next) { doc = clone(next); keep(); return 1; },
    push: function (list) {
      if (!list.length) return 0;
      list.forEach(function (c) { applyChange(doc, c); });
      keep();
      return list.length;
    },
    dump: function () { return clone({ local: true, base: anchor, seq: anchor ? 0 : null, pending: [] }); },
    display: function () { return clone(doc); },
    status: function () { return "device"; },
    pendingCount: function () { return 0; },
    connect: nothing, wake: nothing, close: nothing
  };
}

// Keeps one guild in step with the server. Unsent edits and their numbers are saved before sending, since a
// number reused after a reload would be dropped by the server as a duplicate.
export function createGuildSync(opts) {
  var saved = opts.saved || {};
  var device = saved.device || opts.device || newDeviceId();
  var base = saved.base || { root: {}, colls: {} }, seq = typeof saved.seq === "number" ? saved.seq : null;
  var pending = saved.pending || [], lastN = saved.lastN || 0, display = null;
  var savedN = lastN, baseDirty = false;
  var ws = null, inFlight = 0, awaiting = null, status = "offline", stopped = true, retry = 0, retryTimer = null, pingTimer = null;
  // With a cipher, only what crosses the connection is encrypted; this copy and its queue stay readable.
  var cipher = opts.cipher || null, inbox = Promise.resolve(), locked = false;
  var timers = opts.timers || { set: function (f, ms) { return setTimeout(f, ms); }, clear: function (t) { clearTimeout(t); } };

  function rebuild() {
    display = clone(base);
    pending.forEach(function (p) { applyChange(display, p.change); });
  }
  rebuild();

  function setStatus(s) { if (s !== status) { status = s; if (opts.onStatus) opts.onStatus(s); } }
  function changed(why) { if (opts.onChange) opts.onChange(clone(display), why); }
  function persist() {
    var upto = lastN;
    if (!opts.onPersist) { savedN = upto; return; }
    var parts = { queue: clone({ device: device, pending: pending, lastN: lastN }) };
    if (baseDirty) { parts.base = clone({ base: base, seq: seq }); baseDirty = false; }
    var done = function () { if (upto > savedN) { savedN = upto; flush(); } };
    var r = opts.onPersist(parts);
    if (!r || typeof r.then !== "function") { savedN = Math.max(savedN, upto); return; }
    // A failed local save still sends: the server copy is then the only safe one.
    r.then(done, function (e) { if (parts.base) baseDirty = true; done(); if (opts.onPersistError) opts.onPersistError(e); });
  }

  function dump() { return clone({ device: device, base: base, seq: seq, pending: pending, lastN: lastN }); }

  // An unsent edit to the same field as a newer one is replaced in place, so a long offline stretch stays small.
  function enqueue(c) {
    for (var i = pending.length - 1; i >= inFlight; i--) {
      var p = pending[i].change;
      if (c.coll == null ? p.coll != null : (p.coll !== c.coll || p.id !== c.id)) continue;
      if (c.type === "set" && p.type === "set" && samePath(p.path, c.path)) { p.value = c.value; return; }
      if (c.coll != null || !p.path || !c.path || overlaps(p.path, c.path)) break;
    }
    pending.push({ n: ++lastN, change: c });
  }

  // Records a local edit: `doc` is docFromState() of the state just saved.
  function update(doc) { return push(diffDocs(display, doc)); }

  // Queues changes worked out by the caller, for edits made while server changes wait to reach the page.
  function push(list) {
    if (!list.length) return 0;
    list.forEach(enqueue);
    rebuild();
    persist();
    flush();
    return list.length;
  }

  function send(msg) { try { ws.send(JSON.stringify(msg)); return true; } catch (e) { return false; } }

  function flush() {
    if (!ws || status !== "synced" && status !== "syncing" || inFlight || !pending.length) {
      if (ws && !inFlight && !pending.length && status === "syncing") setStatus("synced");
      return;
    }
    var ready = [];
    for (var i = 0; i < pending.length && ready.length < PUSH_MAX && pending[i].n <= savedN; i++) {
      ready.push(Object.assign({ n: pending[i].n }, pending[i].change));
    }
    setStatus("syncing");
    if (!ready.length) return;
    // Set before any encrypting, so a newer edit can't replace one that is on its way.
    inFlight = ready.length;
    var sock = ws, batch = [], bytes = 0;
    function sendBatch() {
      inFlight = batch.length;
      if (!send({ t: "push", changes: batch })) inFlight = 0;
    }
    // Adds one change, or returns false when it would make the push too big.
    function add(item) {
      var size = JSON.stringify(item).length;
      if (batch.length && bytes + size > PUSH_BYTES) return false;
      batch.push(item); bytes += size;
      return true;
    }
    if (!cipher) {
      for (var j = 0; j < ready.length && add(ready[j]); j++);
      sendBatch();
      return;
    }
    function next(k) {
      if (ws !== sock) return null;
      if (k >= ready.length) return sendBatch();
      return cipher.sealChange(ready[k]).then(function (item) {
        if (ws !== sock) return null;
        return add(item) ? next(k + 1) : sendBatch();
      });
    }
    next(0).catch(function () { if (ws === sock) lock(); });
  }

  // A value that can't be sealed or opened stops this guild, so neither copy overwrites the other.
  function lock() {
    locked = true;
    close();
    if (opts.onError) opts.onError("sealed");
  }

  function dropThrough(n) { pending = pending.filter(function (p) { return p.n > n; }); }

  function takeEntries(entries) {
    var mine = false, theirs = false;
    entries.forEach(function (e) {
      if (seq !== null && e.seq <= seq) return;
      applyChange(base, e.change);
      baseDirty = true;
      seq = e.seq;
      if (e.device === device) { mine = true; pending = pending.filter(function (p) { return p.n !== e.n; }); }
      else theirs = true;
    });
    return { mine: mine, theirs: theirs };
  }

  // A whole message is opened before any of it is applied.
  function openMessage(msg) {
    if (msg.t === "snapshot") {
      return cipher.openSnapshot(msg.root || {}, msg.colls || {}).then(function (doc) { return Object.assign({}, msg, doc); });
    }
    if (msg.t !== "changes") return Promise.resolve(msg);
    return Promise.all((msg.changes || []).map(function (e) {
      return cipher.openChange(e.change).then(function (c) { return Object.assign({}, e, { change: c }); });
    })).then(function (list) { return Object.assign({}, msg, { changes: list }); });
  }

  // Encrypted messages are handled one at a time, in the order they came.
  function receive(raw, sock) {
    var msg;
    try { msg = JSON.parse(raw); } catch (e) { return; }
    if (!msg || typeof msg !== "object") return;
    if (!cipher) { onMessage(msg); return; }
    inbox = inbox.then(function () {
      if (ws !== sock) return null;
      return openMessage(msg).then(function (opened) { if (ws === sock) onMessage(opened); }, function () { if (ws === sock) lock(); });
    }).catch(function (e) { setTimeout(function () { throw e; }); });
  }

  function onMessage(msg) {
    if (msg.t === "snapshot" || (msg.t === "changes" && msg.ackN !== undefined)) {
      var helloGot = null;
      // The answer to hello: what the server has, and how far it got with this device's numbers.
      if (msg.t === "snapshot") { base = { root: msg.root || {}, colls: msg.colls || {} }; seq = msg.seq; baseDirty = true; }
      else helloGot = takeEntries(msg.changes || []);
      if (msg.seq !== undefined) seq = msg.seq;
      dropThrough(msg.ackN || 0);
      if (msg.ackN > lastN) lastN = msg.ackN;
      inFlight = 0; awaiting = null;
      rebuild(); persist();
      setStatus(pending.length ? "syncing" : "synced");
      // "others" means someone else's changes arrived, which the guild switcher marks with a dot.
      changed(msg.t === "snapshot" ? "snapshot" : helloGot && helloGot.theirs ? "others" : "server");
      flush();
      return;
    }
    if (msg.t === "changes") {
      if (seq !== null && msg.changes && msg.changes.length && msg.changes[0].seq > seq + 1) { reconnectNow(); return; }
      var got = takeEntries(msg.changes || []);
      rebuild(); persist();
      if (got.theirs) changed("others");
      if (awaiting && !pending.some(function (p) { return awaiting.indexOf(p.n) >= 0; })) { awaiting = null; inFlight = 0; flush(); }
      return;
    }
    if (msg.t === "ack") {
      var rejected = [];
      (msg.results || []).forEach(function (r) {
        if (r.ok && !r.dup) return;
        var p = pending.filter(function (x) { return x.n === r.n; })[0];
        if (!p) return;
        if (!r.ok && r.reason !== "gap") rejected.push({ change: p.change, reason: r.reason });
        if (r.ok || r.reason !== "gap") pending = pending.filter(function (x) { return x !== p; });
      });
      // Accepted edits stay queued until their broadcast arrives, so the page never flickers back.
      var accepted = (msg.results || []).filter(function (r) { return r.ok && !r.dup; }).map(function (r) { return r.n; });
      inFlight = 0;
      if (rejected.length) { rebuild(); changed("rejected"); if (opts.onReject) opts.onReject(rejected); }
      persist();
      // The next batch waits until this one's broadcast has come back, so its edits are not sent twice.
      awaiting = accepted.filter(function (n) { return pending.some(function (p) { return p.n === n; }); });
      if (awaiting.length) inFlight = awaiting.length;
      else { awaiting = null; flush(); }
      return;
    }
    if (msg.t === "error" && opts.onError) opts.onError(msg.code);
  }

  function schedulePing() {
    if (pingTimer) timers.clear(pingTimer);
    pingTimer = timers.set(function () { if (ws) send({ t: "ping" }); schedulePing(); }, PING_MS);
  }

  function open() {
    if (stopped || ws) return;
    setStatus("connecting");
    var sock;
    try { sock = opts.socket(); } catch (e) { scheduleRetry(); return; }
    ws = sock;
    sock.onopen = function () {
      retry = 0;
      send({ t: "hello", proto: SYNC_PROTO, device: device, since: seq === null ? undefined : seq });
      schedulePing();
    };
    sock.onmessage = function (ev) { if (ws === sock) receive(ev.data, sock); };
    sock.onclose = function (ev) {
      if (ws !== sock) return;
      ws = null; inFlight = 0; awaiting = null;
      if (pingTimer) { timers.clear(pingTimer); pingTimer = null; }
      setStatus("offline");
      if (ev && ev.code === 4002) { stopped = true; if (opts.onError) opts.onError("proto"); return; }
      if (opts.onClose && ev) opts.onClose(ev.code);
      scheduleRetry();
    };
    sock.onerror = function () { /* onclose follows */ };
  }

  function scheduleRetry() {
    if (stopped || retryTimer) return;
    var wait = Math.min(BACKOFF_MAX, 1000 * Math.pow(2, retry++));
    retryTimer = timers.set(function () { retryTimer = null; open(); }, wait);
  }

  function reconnectNow() {
    if (retryTimer) { timers.clear(retryTimer); retryTimer = null; }
    if (ws) { var s = ws; ws = null; try { s.close(); } catch (e) { /* already closed */ } }
    retry = 0;
    open();
  }

  function close() {
    stopped = true;
    if (retryTimer) { timers.clear(retryTimer); retryTimer = null; }
    if (pingTimer) { timers.clear(pingTimer); pingTimer = null; }
    if (ws) { var s = ws; ws = null; try { s.close(1000, "closed"); } catch (e) { /* already closed */ } }
    setStatus("offline");
  }

  return {
    update: update,
    push: push,
    dump: dump,
    display: function () { return clone(display); },
    status: function () { return status; },
    pendingCount: function () { return pending.length; },
    device: device,
    connect: function () { if (locked) return; stopped = false; open(); },
    // Called on focus and on coming back online, so a dropped connection doesn't wait out its backoff.
    wake: function () { if (!stopped && !ws) reconnectNow(); },
    close: close
  };
}
