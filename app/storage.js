// Signed-in storage for each guild's copy and its unsent edits, all through openStore() so the phone apps
// can swap IndexedDB for SQLite in one place; local-only use keeps localStorage in state.js.

export var IDB_NAME = "sidequest-sync";
var IDB_STORE = "kv";

// Keeps values as JSON text, so tests see the same copying a real store does.
export function memoryBackend() {
  var data = {};
  return {
    get: function (k) { return Promise.resolve(data[k] === undefined ? undefined : JSON.parse(data[k])); },
    putMany: function (obj) { Object.keys(obj).forEach(function (k) { data[k] = JSON.stringify(obj[k]); }); return Promise.resolve(); },
    del: function (keys) { keys.forEach(function (k) { delete data[k]; }); return Promise.resolve(); },
    keys: function () { return Promise.resolve(Object.keys(data)); }
  };
}

export function idbBackend(name) {
  var opening = null;
  function db() {
    if (opening) return opening;
    opening = new Promise(function (resolve, reject) {
      var req = window.indexedDB.open(name || IDB_NAME, 1);
      req.onupgradeneeded = function () { req.result.createObjectStore(IDB_STORE); };
      req.onsuccess = function () {
        var d = req.result;
        // Another tab upgrading the database closes this connection; the next call reopens it.
        d.onversionchange = function () { d.close(); opening = null; };
        resolve(d);
      };
      req.onerror = function () { opening = null; reject(req.error); };
    });
    return opening;
  }
  // Runs `fn` in one transaction and resolves with its request's result once the transaction commits.
  function tx(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (resolve, reject) {
        var t = d.transaction(IDB_STORE, mode), req = fn(t.objectStore(IDB_STORE));
        t.oncomplete = function () { resolve(req ? req.result : undefined); };
        t.onerror = t.onabort = function () { reject(t.error); };
      });
    });
  }
  return {
    get: function (k) { return tx("readonly", function (s) { return s.get(k); }); },
    putMany: function (obj) { return tx("readwrite", function (s) { Object.keys(obj).forEach(function (k) { s.put(obj[k], k); }); }); },
    del: function (keys) { return tx("readwrite", function (s) { keys.forEach(function (k) { s.delete(k); }); }); },
    keys: function () { return tx("readonly", function (s) { return s.getAllKeys(); }); }
  };
}

// Wraps a backend so writes made while one is running join a single next write, latest value winning.
// Each put() resolves once a write holding that value, or a newer one for the same key, has committed.
export function openStore(backend) {
  var queued = null, waiters = [], running = false;
  function run() {
    if (running || !queued) return;
    running = true;
    var batch = queued, ws = waiters;
    queued = null; waiters = [];
    backend.putMany(batch)
      .then(function () { ws.forEach(function (w) { w.resolve(); }); }, function (e) { ws.forEach(function (w) { w.reject(e); }); })
      .then(function () { running = false; run(); });
  }
  function put(obj) {
    queued = Object.assign(queued || {}, obj);
    return new Promise(function (resolve, reject) { waiters.push({ resolve: resolve, reject: reject }); run(); });
  }
  return {
    get: function (k) { return backend.get(k); },
    put: put,
    keys: function (prefix) {
      return backend.keys().then(function (list) {
        return list.filter(function (k) { return typeof k === "string" && k.indexOf(prefix || "") === 0; }).sort();
      });
    },
    // Waits for queued writes first, so a delete is never undone by a write that was already on its way.
    del: function (keys) {
      if (queued) keys.forEach(function (k) { delete queued[k]; });
      return put({}).then(function () { return backend.del(keys); });
    }
  };
}

function guildKey(id, part) { return "guild:" + id + ":" + part; }

// One guild's saved copy in the shape createGuildSync() takes as `saved`, or null when there is none.
export function loadGuild(store, id) {
  return Promise.all([store.get(guildKey(id, "base")), store.get(guildKey(id, "queue"))]).then(function (got) {
    if (!got[0] && !got[1]) return null;
    return Object.assign({}, got[0] || {}, got[1] || {});
  });
}

// Saves what createGuildSync() hands to onPersist; the queue and the base go in one transaction.
export function saveGuild(store, id, parts) {
  var obj = {};
  if (parts.queue) obj[guildKey(id, "queue")] = parts.queue;
  if (parts.base) obj[guildKey(id, "base")] = parts.base;
  return store.put(obj);
}

export function forgetGuild(store, id) { return store.del([guildKey(id, "base"), guildKey(id, "queue")]); }

export function savedGuildIds(store) {
  return store.keys("guild:").then(function (list) {
    var seen = {};
    list.forEach(function (k) { seen[k.slice(6, k.lastIndexOf(":"))] = true; });
    return Object.keys(seen).sort();
  });
}

// Removes everything signed-in use kept on this device (sign-out without keeping a copy).
export function clearAll(store) { return store.keys("").then(function (list) { return store.del(list); }); }
