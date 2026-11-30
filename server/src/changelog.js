// The server-ordered change log for one guild: current records plus a numbered log of accepted changes.
// `store` is { all(sql, ...args), run(sql, ...args), tx(fn) }, so the same code runs in a Durable Object and in node tests.

// The byte limits fit a 150 KB brandmark as base64 text, with room to grow by a third if encrypted.
export const LIMITS = { changesPerPush: 200, changeBytes: 393216, recordBytes: 393216, idLength: 64, pathLength: 8, depth: 12 };
const NAME = /^[a-zA-Z][a-zA-Z0-9]{0,31}$/;
const DEVICE = /^[A-Za-z0-9_-]{8,64}$/;
const BAD_KEYS = ["__proto__", "constructor", "prototype"];
const TYPES = ["set", "unset", "create", "remove", "move"];

export function validDevice(id) { return typeof id === "string" && DEVICE.test(id); }

export function initSchema(store) {
  store.run("CREATE TABLE IF NOT EXISTS rec (coll TEXT NOT NULL, id TEXT NOT NULL, ord REAL NOT NULL, json TEXT NOT NULL, PRIMARY KEY (coll, id))");
  store.run("CREATE TABLE IF NOT EXISTS root (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL)");
  store.run("INSERT OR IGNORE INTO root (id, json) VALUES (1, '{}')");
  store.run("CREATE TABLE IF NOT EXISTS log (seq INTEGER PRIMARY KEY, device TEXT NOT NULL, n INTEGER NOT NULL, at INTEGER NOT NULL, json TEXT NOT NULL)");
  store.run("CREATE TABLE IF NOT EXISTS device (device TEXT PRIMARY KEY, last_n INTEGER NOT NULL)");
  store.run("CREATE TABLE IF NOT EXISTS base (id INTEGER PRIMARY KEY CHECK (id = 1), seq INTEGER NOT NULL, head INTEGER NOT NULL)");
  store.run("INSERT OR IGNORE INTO base (id, seq, head) VALUES (1, 0, 0)");
}

function depthOf(v, d) {
  if (v === null || typeof v !== "object") return d;
  let max = d + 1;
  for (const k of Object.keys(v)) max = Math.max(max, depthOf(v[k], d + 1));
  return max;
}

function plain(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function goodId(v) { return typeof v === "string" && v.length >= 1 && v.length <= LIMITS.idLength; }

function goodPath(p) {
  return Array.isArray(p) && p.length >= 1 && p.length <= LIMITS.pathLength
    && p.every((k) => typeof k === "string" && k.length >= 1 && k.length <= LIMITS.idLength && BAD_KEYS.indexOf(k) < 0);
}

// Returns a reason when a change is malformed, or null when it can be tried.
export function validate(c) {
  if (!plain(c) || TYPES.indexOf(c.type) < 0) return "bad_change";
  const root = c.coll == null;
  if (!root && !(typeof c.coll === "string" && NAME.test(c.coll))) return "bad_change";
  if (root && (c.type === "create" || c.type === "remove" || c.type === "move")) return "bad_change";
  if (!root && !goodId(c.id)) return "bad_change";
  if ((c.type === "set" || c.type === "unset") && !goodPath(c.path)) return "bad_change";
  if (c.type === "set" && c.value === undefined) return "bad_change";
  if (c.type === "create" && !(plain(c.record) && c.record.id === c.id)) return "bad_change";
  if ((c.type === "create" || c.type === "move") && c.after != null && !goodId(c.after)) return "bad_change";
  let size;
  try { size = JSON.stringify(c).length; } catch (e) { return "bad_change"; }
  if (size > LIMITS.changeBytes) return "too_big";
  if (depthOf(c.value, 0) > LIMITS.depth || depthOf(c.record, 0) > LIMITS.depth) return "too_deep";
  return null;
}

const PERSONAL_COLLS = ["errands", "ideas", "files"];
// The Guild rules. Personal records stay in the personal guild. In a shared guild only the Guildmaster deletes
// quests, uses the Bin, and sets the guild's settings; a member may move a Candidate they made, and record history.
export function authorize(c, ctx, store) {
  if (!ctx) return null;
  if (!ctx.personal && (PERSONAL_COLLS.indexOf(c.coll) >= 0 || (c.coll == null && c.path && c.path[0] === "me"))) return "personal_only";
  if (ctx.role === "guildmaster") return null;
  if (c.coll == null) return c.path && c.path[0] === "guild" && c.path[1] === "hist" ? null : "guildmaster_only";
  if (c.coll === "bin") return "guildmaster_only";
  // Vaulting is open to members; bringing a quest back out of the Vault is the Guildmaster's.
  if (c.coll === "quests" && c.path && c.path[0] === "vault" && (c.type === "unset" || c.value === null)) return "guildmaster_only";
  if (c.coll === "quests" && c.type === "remove") {
    const rec = store ? getRec(store, "quests", c.id) : null;
    if (rec && rec.data.status === "candidate" && rec.data.by && rec.data.by === ctx.userId) return null;
    return "guildmaster_only";
  }
  return null;
}

function setPath(obj, path, value) {
  let cur = obj;
  for (let i = 0; i < path.length - 1; i++) {
    const k = path[i];
    if (cur[k] === undefined) cur[k] = {};
    if (!plain(cur[k])) return false;
    cur = cur[k];
  }
  cur[path[path.length - 1]] = value;
  return true;
}

function unsetPath(obj, path) {
  let cur = obj;
  for (let i = 0; i < path.length - 1; i++) {
    if (!plain(cur[path[i]])) return;
    cur = cur[path[i]];
  }
  delete cur[path[path.length - 1]];
}

function getRec(store, coll, id) {
  const rows = store.all("SELECT ord, json FROM rec WHERE coll = ? AND id = ?", coll, id);
  return rows.length ? { ord: rows[0].ord, data: JSON.parse(rows[0].json) } : null;
}

function renumber(store, coll) {
  const rows = store.all("SELECT id FROM rec WHERE coll = ? ORDER BY ord, id", coll);
  rows.forEach((r, i) => store.run("UPDATE rec SET ord = ? WHERE coll = ? AND id = ?", i + 1, coll, r.id));
}

// Picks an order value just after `after` (or first when null, last when undefined) for a record that is not yet placed.
function placeAfter(store, coll, id, after) {
  if (after === undefined) {
    const max = store.all("SELECT MAX(ord) AS m FROM rec WHERE coll = ? AND id != ?", coll, id)[0].m;
    return (max == null ? 0 : max) + 1;
  }
  if (after === null) {
    const min = store.all("SELECT MIN(ord) AS m FROM rec WHERE coll = ? AND id != ?", coll, id)[0].m;
    return (min == null ? 1 : min) - 1;
  }
  const a = getRec(store, coll, after);
  if (!a) return null;
  const next = store.all("SELECT MIN(ord) AS m FROM rec WHERE coll = ? AND ord > ? AND id != ?", coll, a.ord, id)[0].m;
  if (next == null) return a.ord + 1;
  if (next - a.ord < 1e-9) { renumber(store, coll); return placeAfter(store, coll, id, after); }
  return (a.ord + next) / 2;
}

function writeRec(store, coll, id, data) {
  const json = JSON.stringify(data);
  if (json.length > LIMITS.recordBytes) return "too_big";
  store.run("UPDATE rec SET json = ? WHERE coll = ? AND id = ?", json, coll, id);
  return null;
}

// Applies one change to the stored data. Returns a reason when it cannot apply, or null.
function apply(store, c) {
  if (c.coll == null) {
    const root = JSON.parse(store.all("SELECT json FROM root WHERE id = 1")[0].json);
    if (c.type === "set") { if (!setPath(root, c.path, c.value)) return "bad_path"; }
    else unsetPath(root, c.path);
    const json = JSON.stringify(root);
    if (json.length > LIMITS.recordBytes) return "too_big";
    store.run("UPDATE root SET json = ? WHERE id = 1", json);
    return null;
  }
  if (c.type === "create") {
    if (getRec(store, c.coll, c.id)) return "exists";
    // A record placed after one deleted elsewhere goes last rather than being lost.
    let ord = placeAfter(store, c.coll, c.id, c.after);
    if (ord === null) ord = placeAfter(store, c.coll, c.id, undefined);
    const json = JSON.stringify(c.record);
    if (json.length > LIMITS.recordBytes) return "too_big";
    store.run("INSERT INTO rec (coll, id, ord, json) VALUES (?, ?, ?, ?)", c.coll, c.id, ord, json);
    return null;
  }
  const rec = getRec(store, c.coll, c.id);
  if (!rec) return "gone";
  if (c.type === "remove") { store.run("DELETE FROM rec WHERE coll = ? AND id = ?", c.coll, c.id); return null; }
  if (c.type === "move") {
    const ord = placeAfter(store, c.coll, c.id, c.after);
    if (ord === null) return "gone";
    store.run("UPDATE rec SET ord = ? WHERE coll = ? AND id = ?", ord, c.coll, c.id);
    return null;
  }
  if (c.type === "set") { if (!setPath(rec.data, c.path, c.value)) return "bad_path"; }
  else unsetPath(rec.data, c.path);
  return writeRec(store, c.coll, c.id, rec.data);
}

function lastN(store, device) {
  const rows = store.all("SELECT last_n FROM device WHERE device = ?", device);
  return rows.length ? rows[0].last_n : 0;
}

function logIt(store, device, n, change, now) {
  const seq = store.all("SELECT head FROM base WHERE id = 1")[0].head + 1;
  store.run("INSERT INTO log (seq, device, n, at, json) VALUES (?, ?, ?, ?, ?)", seq, device, n, now, JSON.stringify(change));
  store.run("UPDATE base SET head = ? WHERE id = 1", seq);
  return { seq: seq, device: device, n: n, change: change };
}

export function headSeq(store) { return store.all("SELECT head FROM base WHERE id = 1")[0].head; }

// Takes one device's pushed changes in order. A change the server cannot apply still uses up its number,
// so the device moves on; a number that skips ahead stops the batch so the device resends from the gap.
export function receive(store, device, changes, ctx, now) {
  if (!validDevice(device)) return { error: "bad_device" };
  if (!Array.isArray(changes) || changes.length > LIMITS.changesPerPush) return { error: "too_many" };
  return store.tx(() => {
    const results = [], accepted = [];
    let last = lastN(store, device);
    for (const c of changes) {
      const n = c && c.n;
      if (!Number.isInteger(n) || n < 1) { results.push({ n: n, ok: false, reason: "bad_change" }); break; }
      if (n <= last) { results.push({ n: n, ok: true, dup: true }); continue; }
      if (n !== last + 1) { results.push({ n: n, ok: false, reason: "gap" }); break; }
      const change = Object.assign({}, c);
      delete change.n;
      const reason = validate(change) || authorize(change, ctx, store) || apply(store, change);
      last = n;
      if (reason) { results.push({ n: n, ok: false, reason: reason }); continue; }
      const entry = logIt(store, device, n, change, now);
      accepted.push(entry);
      results.push({ n: n, ok: true, seq: entry.seq });
    }
    store.run("INSERT INTO device (device, last_n) VALUES (?, ?) ON CONFLICT(device) DO UPDATE SET last_n = excluded.last_n", device, last);
    return { ackN: last, results: results, accepted: accepted };
  });
}

export function snapshot(store) {
  const colls = {};
  store.all("SELECT coll, json FROM rec ORDER BY coll, ord, id").forEach((r) => {
    (colls[r.coll] = colls[r.coll] || []).push(JSON.parse(r.json));
  });
  return { seq: headSeq(store), root: JSON.parse(store.all("SELECT json FROM root WHERE id = 1")[0].json), colls: colls };
}

// What a device that last saw `since` needs: the changes after it, or a full snapshot when the log no longer reaches back.
export function catchUp(store, since) {
  const base = store.all("SELECT seq, head FROM base WHERE id = 1")[0];
  if (!Number.isInteger(since) || since < base.seq || since > base.head) return Object.assign({ kind: "snapshot" }, snapshot(store));
  const rows = store.all("SELECT seq, device, n, json FROM log WHERE seq > ? ORDER BY seq", since);
  return {
    kind: "changes", seq: base.head,
    changes: rows.map((r) => ({ seq: r.seq, device: r.device, n: r.n, change: JSON.parse(r.json) }))
  };
}

export function ackFor(store, device) { return lastN(store, device); }

// Drops log entries recorded before `before` (milliseconds). Devices behind that point get a snapshot next time.
export function compact(store, before) {
  const top = store.all("SELECT MAX(seq) AS m FROM log WHERE at < ?", before)[0].m;
  if (top == null) return 0;
  return store.tx(() => {
    store.run("DELETE FROM log WHERE seq <= ?", top);
    store.run("UPDATE base SET seq = MAX(seq, ?) WHERE id = 1", top);
    return top;
  });
}
