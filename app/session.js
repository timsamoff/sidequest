// Signed-in use on the web app: who is signed in, loading and syncing each guild, first sign-in, and sign-out.
// It loads from its own script tag, which the single-file build removes along with this file.
import { state, ui, setState, normalize, save, defaults, autoVault, purgeBin, useSyncSave, stopSyncSave, accountMarker, forgetKeptCopy, ACCOUNT_KEY, KEPT_KEY, KEY2, isSampleOrBlank } from "./state.js";
import { renderAll, renderChrome, go } from "./app.js";
import { setGuildView, clearGuildView, setAccount, openGuild, showsQuest, leadsGuild, account, ALL_GUILDS } from "./guild-view.js";
import { findQuest } from "./model.js";
import { createGuildSync, createLocalCopy, docsFromState, stateFromDocs, diffDocs, mergeDevice, editsSince, signInCopy, DEVICE_SETTINGS } from "./sync.js";
import { openStore, idbBackend, saveGuild, loadGuild, forgetGuild, savedGuildIds, clearAll } from "./storage.js";
import { openModal, closeModal } from "./dialogs.js";
import { saveFile, backupJSON } from "./files.js";
import { el, on, notify } from "./dom.js";
import { iso, TODAY } from "./dates.js";

// Device settings are kept here while signed in, since the guild copies never hold them.
var DEVICE_KEY = "sidequest-device-settings";
var FIRST_SYNC_MS = 15000;
var store = null, engines = {}, marker = null, lastDocs = null, joining = false, upgrading = false, waiting = {}, typingTimer = null, remoteWaiting = false, warned = false;

function api(path, body) {
  var opts = { credentials: "same-origin", headers: {} };
  if (body !== undefined) { opts.method = "POST"; opts.headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(body); }
  return window.fetch(path, opts).then(function (res) {
    return res.json().then(function (data) { return { ok: res.ok, status: res.status, body: data }; }, function () { return { ok: false, status: res.status, body: null }; });
  });
}

function wsUrl(id) { return (window.location.protocol === "https:" ? "wss://" : "ws://") + window.location.host + "/api/v1/guilds/" + encodeURIComponent(id) + "/sync"; }
function tagOf(id) { return id === marker.personal ? "" : id; }
function sharedIds() { return Object.keys(engines).filter(function (id) { return id !== marker.personal; }); }
function writeMarker() { try { window.localStorage.setItem(ACCOUNT_KEY, JSON.stringify(marker)); } catch (e) { /* no room */ } }
// Who is signed in is stored with the marker, so the app still knows when it opens offline.
function userCard(u) { return { id: u.id, username: u.username, name: u.name, email: u.email, admin: !!u.admin }; }
function rememberUser(user) { marker.user = user ? userCard(user) : null; writeMarker(); setAccount({ user: marker.user }); }

function deviceSettings(s) {
  var out = {};
  DEVICE_SETTINGS.forEach(function (k) { if (s.settings[k] !== undefined) out[k] = s.settings[k]; });
  return out;
}
function storedDevice() { try { return JSON.parse(window.localStorage.getItem(DEVICE_KEY) || "null") || {}; } catch (e) { return {}; } }

// Another account's changed copy is stored apart until that account signs in again.
function asideKey(userId) { return KEY2 + "-kept-" + userId; }
function readJSON(key) { try { return JSON.parse(window.localStorage.getItem(key) || "null"); } catch (e) { return null; } }
function blankDevice() { var d = defaults(); Object.assign(d.settings, deviceSettings(state)); return d; }

// The Personal Sidequest syncs on the paid plan only. Without it, this device's copy is the one in use.
function paid() { return !!marker && marker.plan === "paid"; }
function startEngine(id, saved) {
  var local = id === marker.personal && (saved ? !!saved.local : !paid());
  engines[id] = local ? localCopy(id, saved) : syncEngine(id, saved);
  return engines[id];
}
function localCopy(id, saved) {
  return createLocalCopy({
    saved: saved,
    onPersist: function (parts) { return saveGuild(store, id, parts); },
    onPersistError: function () { saveFailed("This device couldn’t save your changes. Save a backup from Options."); }
  });
}
function saveFailed(text) {
  if (warned) return;
  warned = true;
  notify(text, null, "problem");
}
// `live` holds off local saves while a new connection waits to replace a local copy.
function syncEngine(id, saved, live) {
  return createGuildSync({
    saved: saved,
    socket: function () { return new window.WebSocket(wsUrl(id)); },
    onPersist: function (parts) { return !live || live() ? saveGuild(store, id, parts) : null; },
    onChange: function (doc, why) { remoteChanged(id, why); },
    // 4001: membership changed (removed, left, transferred, or the guild deleted), so the guild list is checked.
    onClose: function (code) { if (code === 4001) refreshGuilds(); },
    onStatus: showStatus,
    onReject: function () { notify("A change couldn’t be saved to the server and was undone.", null, "problem"); },
    onError: function (code) {
      if (code === "sealed") notify("This guild’s data couldn’t be opened, so syncing is paused. The copy on this device is unchanged.", null, "problem");
    },
    onPersistError: function () { saveFailed("This device couldn’t save a copy of your changes. They’re still sent to the server."); }
  });
}

// A personal document in the shape this app saves, so two copies compare cleanly.
function personalState(doc) { return normalize(stateFromDocs(doc, {}, state)); }
function personalDoc(s) { return docsFromState(s, [])[""]; }

// Swaps how the Personal Sidequest is held when the plan changes. Resolves once that's settled.
function fitPersonal() {
  var e = engines[marker.personal];
  if (!e || paid() === !e.local) return Promise.resolve();
  if (paid()) return startSyncing();
  stopSyncing(e);
  return Promise.resolve();
}
function stopSyncing(e) {
  flushLocal();
  var d = e.dump(), synced = d.seq !== null;
  var copy = localCopy(marker.personal, { local: personalDoc(personalState(e.display())), anchor: synced ? personalDoc(personalState(d.base)) : null });
  engines[marker.personal] = copy;
  e.close();
  copy.save().catch(function () { saveFailed("This device couldn’t save your changes. Save a backup from Options."); });
  publishGuilds(); showStatus();
  if (synced) notify("Your Personal Sidequest has stopped syncing. It stays on this device.");
}
// The new connection runs beside the local copy and replaces it only once it's clear what to keep.
function startSyncing() {
  if (upgrading) return Promise.resolve();
  upgrading = true;
  var id = marker.personal, adopted = false;
  var next = syncEngine(id, null, function () { return adopted; });
  var first = waitForFirst(id);
  next.connect();
  return first.then(function () {
    flushLocal();
    var dev = personalState(engines[id].display());
    if (isEmptyDoc(next.display())) return "upload";
    if (engines[id].dump().base) return "edits";
    if (isSampleOrBlank(dev)) return "take";
    return askHowToJoin(dev, "Keep syncing off for now");
  }).then(function (how) {
    if (!how) { next.close(); return; }
    flushLocal();
    var doc = engines[id].display(), anchor = engines[id].dump().base;
    adopted = true; engines[id] = next;
    var d = next.dump();
    saveGuild(store, id, { base: { base: d.base, seq: d.seq }, queue: { device: d.device, pending: d.pending, lastN: d.lastN } });
    if (how === "upload") next.update(doc);
    if (how === "edits") next.push(editsSince(anchor, doc, next.display()));
    if (how === "merge") next.update(personalDoc(mergeDevice(personalState(next.display()), personalState(doc))));
    publishGuilds(); showStatus(); applyRemote();
    notify("Your Personal Sidequest now syncs across your devices.");
  }).catch(function () { next.close(); }).then(function () { upgrading = false; });
}
// Takes the server's guild list and plan.
function takeGuilds(body) {
  marker.plan = body.plan;
  matchGuilds(body.guilds);
  return fitPersonal();
}

function stateFromEngines(local) {
  var shared = {};
  sharedIds().forEach(function (id) { shared[id] = engines[id].display(); });
  return normalize(stateFromDocs(engines[marker.personal].display(), shared, local));
}

// Server changes wait while a field or dialog is open, since replacing the data under it would lose the edit.
function editing() {
  var a = document.activeElement, tag = a && a.tagName;
  return !document.getElementById("overlay").hidden || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!(a && a.isContentEditable);
}

function remoteChanged(id, why) {
  if (waiting[id]) { var w = waiting[id]; delete waiting[id]; w(); }
  if (joining) return;
  // Someone else's changes in a guild that isn't showing put a dot on it in the switcher.
  var open = openGuild();
  if (why === "others" && open !== ALL_GUILDS && tagOf(id) !== open) {
    marker.unseen = marker.unseen || {};
    if (!marker.unseen[id]) { marker.unseen[id] = true; writeMarker(); publishGuilds(); renderChrome(); }
  }
  applyRemote();
}

// Tells the bundled app the guild list, the plan, and how to switch and make guilds.
function publishGuilds() {
  var unseen = marker.unseen || {};
  setAccount({
    guilds: (marker.guilds || []).map(function (g) { return Object.assign({}, g, { unseen: !!unseen[g.id] }); }),
    plan: marker.plan || "free", personalSync: !!engines[marker.personal] && !engines[marker.personal].local, switchGuild: switchGuild, createGuild: createGuild,
    editGuild: editGuild, deleteGuild: deleteGuild, leaveGuild: leaveGuild, transferGuild: transferGuild, guildMembers: guildMembers,
    guildInvites: guildInvites, createInvite: createInvite, revokeInvite: revokeInvite, removeMember: removeMember,
    guestLinks: guestLinks, createGuestLink: createGuestLink, revokeGuestLink: revokeGuestLink,
    exportData: exportData, deletionPlan: deletionPlan, deleteAccount: deleteMyAccount
  });
}

function switchGuild(tag) {
  marker.open = tag;
  if (tag === ALL_GUILDS) marker.unseen = {};
  else if (marker.unseen) delete marker.unseen[tag === "" ? marker.personal : tag];
  writeMarker();
  setGuildView(tag);
  publishGuilds();
  // A quest page from another guild would show a quest the new view hides.
  var q = ui.view.indexOf("quest:") === 0 ? findQuest(ui.view.slice(6)) : null;
  if (q && !showsQuest(q)) go("projects"); else renderAll();
}

function refreshGuilds() {
  return api("/api/guilds").then(function (g) {
    if (g.ok && g.body && g.body.guilds) { takeGuilds(g.body); renderChrome(); }
  }, function () { /* offline: checked again on the next connection */ });
}

// Each resolves null when done, or a message saying why not. The guild list is refreshed afterward.
function guildCall(path, body, method) {
  var opts = { method: method || "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" } };
  if (body !== undefined) opts.body = JSON.stringify(body);
  return window.fetch(path, opts).then(function (res) {
    return res.json().catch(function () { return {}; }).then(function (data) {
      if (!res.ok) return data.message || "That didn’t work. Try again.";
      return refreshGuilds().then(function () { applyRemote(); return null; });
    });
  }, function () { return "Sidequest couldn’t reach the server. Try again when you’re online."; });
}
function editGuild(id, name, color) { return guildCall("/api/guilds/" + encodeURIComponent(id), { name: name, color: color }, "PATCH"); }
function deleteGuild(id) { return guildCall("/api/guilds/" + encodeURIComponent(id), undefined, "DELETE"); }
function leaveGuild(id) { return guildCall("/api/guilds/" + encodeURIComponent(id) + "/leave", {}); }
function transferGuild(id, userId) { return guildCall("/api/guilds/" + encodeURIComponent(id) + "/transfer", { userId: userId }); }
function guildMembers(id) {
  return api("/api/guilds/" + encodeURIComponent(id) + "/members").then(function (r) { return r.ok && r.body ? r.body.members : null; }, function () { return null; });
}

function guildInvites(id) {
  return api("/api/guilds/" + encodeURIComponent(id) + "/invites").then(function (r) { return r.ok && r.body ? r.body.invites : null; }, function () { return null; });
}
// Resolves { invite } with its token, or { error }.
function createInvite(id, days, singleUse) {
  return api("/api/guilds/" + encodeURIComponent(id) + "/invites", { days: days, singleUse: singleUse }).then(function (r) {
    if (r.status === 402) return { error: "Inviting adventurers comes with the paid plan.", paid: true };
    if (!r.ok || !r.body || !r.body.invite) return { error: (r.body && r.body.message) || "The invite couldn\u2019t be made. Try again." };
    return { invite: r.body.invite, link: window.location.origin + "/join/" + r.body.invite.token };
  }, function () { return { error: OFFLINE }; });
}
function revokeInvite(id, inviteId) { return guildCall("/api/guilds/" + encodeURIComponent(id) + "/invites/" + encodeURIComponent(inviteId), undefined, "DELETE"); }
function removeMember(id, userId) { return guildCall("/api/guilds/" + encodeURIComponent(id) + "/members/" + encodeURIComponent(userId), undefined, "DELETE"); }
var OFFLINE = "Sidequest couldn\u2019t reach the server. Try again when you\u2019re online.";

// Everything this device holds for the account, in the backup file's shape so Restore backup can read it.
function exportData() {
  var out = Object.assign({}, JSON.parse(JSON.stringify(state)), {
    exportedAt: new Date().toISOString(),
    account: account.user ? { username: account.user.username, email: account.user.email } : null,
    guildList: (marker.guilds || []).map(function (g) { return { name: g.personal ? "Personal Sidequest" : g.name, role: g.role }; })
  });
  var name = "sidequest-data-" + iso(TODAY) + ".json";
  return saveFile(name, JSON.stringify(out, null, 2), "application/json", "Sidequest data", ".json").then(function (r) { if (r !== "manual") notify("Your data was saved."); return null; }, function (e) {
    return e && (e.code === "declined" || e.name === "AbortError") ? null : "Your data couldn\u2019t be saved.";
  });
}
function deletionPlan() {
  return api("/api/account/deletion").then(function (r) { return r.ok && r.body ? r.body.plan : null; }, function () { return null; });
}
// Resolves a message when it can't, or deletes the account and then this device's synced copy (keeping the
// personal guild when asked) and reloads.
function deleteMyAccount(decisions, confirm, keep) {
  return api("/api/account/deletion", { decisions: decisions, confirm: confirm }).then(function (r) {
    if (!r.ok) return (r.body && r.body.message) || "Your account couldn\u2019t be deleted. Try again.";
    leave(keep, false, false);
    return null;
  }, function () { return OFFLINE; });
}

// Guest links are made per quest in the quest's guild ("" is the personal guild).
function serverGuild(tag) { return tag ? tag : marker.personal; }
function guestUrl(token) { return window.location.origin + "/guest/" + token; }
function guestLinks(tag, questId) {
  return api("/api/guilds/" + encodeURIComponent(serverGuild(tag)) + "/guests?quest=" + encodeURIComponent(questId)).then(function (r) {
    return r.ok && r.body ? r.body.links.map(function (l) { return Object.assign({ url: guestUrl(l.token) }, l); }) : null;
  }, function () { return null; });
}
// Resolves { url } for the new link, or { error }.
function createGuestLink(tag, questId, title, html, expiresAt) {
  return api("/api/guilds/" + encodeURIComponent(serverGuild(tag)) + "/guests", { questId: questId, title: title, html: html, expiresAt: expiresAt }).then(function (r) {
    if (!r.ok || !r.body || !r.body.link) return { error: (r.body && r.body.message) || "The guest link couldn\u2019t be made. Try again." };
    return { url: guestUrl(r.body.link.token) };
  }, function () { return { error: OFFLINE }; });
}
function revokeGuestLink(tag, token) {
  var opts = { method: "DELETE", credentials: "same-origin" };
  return window.fetch("/api/guilds/" + encodeURIComponent(serverGuild(tag)) + "/guests/" + encodeURIComponent(token), opts).then(function (res) {
    return res.ok ? null : res.json().then(function (d) { return d.message || "That didn\u2019t work. Try again."; }, function () { return "That didn\u2019t work. Try again."; });
  }, function () { return OFFLINE; });
}

// Resolves null once the guild is made and open, or a message saying why it wasn't.
function createGuild(name, color) {
  return api("/api/guilds", { name: name, color: color }).then(function (r) {
    if (r.status === 402) return "More guilds come with the paid plan.";
    if (!r.ok || !r.body || !r.body.guild) return (r.body && r.body.message) || "The guild couldn’t be made. Try again.";
    var made = r.body.guild;
    return api("/api/guilds").then(function (g) {
      if (g.ok && g.body && g.body.guilds) takeGuilds(g.body);
      if (engines[made.id]) engines[made.id].connect();
      switchGuild(made.id);
      notify("“" + made.name + "” is ready.");
      return null;
    });
  }, function () { return "Sidequest couldn’t reach the server. Try again when you’re online."; });
}

function applyRemote() {
  if (editing()) {
    if (!remoteWaiting) { remoteWaiting = true; window.setTimeout(retryRemote, 1000); }
    return;
  }
  remoteWaiting = false;
  setState(stateFromEngines(state));
  lastDocs = docsFromState(state, sharedIds());
  renderAll();
}
function retryRemote() { remoteWaiting = false; applyRemote(); }

// Every save while signed in: changes since the last save go to each guild's queue.
function syncSave(s, typing) {
  try { window.localStorage.setItem(DEVICE_KEY, JSON.stringify(deviceSettings(s))); } catch (e) { /* no room */ }
  if (typingTimer) { window.clearTimeout(typingTimer); typingTimer = null; }
  if (typing) { typingTimer = window.setTimeout(flushLocal, 800); return; }
  flushLocal();
}
function flushLocal() {
  typingTimer = null;
  if (!lastDocs) return;
  var docs = docsFromState(state, sharedIds());
  Object.keys(docs).forEach(function (tag) {
    var e = engines[tag === "" ? marker.personal : tag];
    if (!e) return;
    var list = diffDocs(lastDocs[tag] || { root: {}, colls: {} }, docs[tag]);
    // A member never sends the guild's settings, which only its Guildmaster may change; history still goes.
    if (!leadsGuild(tag)) list = list.filter(function (c) { return c.coll != null || !(c.path[0] === "guild" && c.path[1] !== "hist"); });
    e.push(list);
  });
  lastDocs = docs;
}

var ORDER = ["signedout", "offline", "connecting", "syncing", "synced"];
function showStatus() {
  var live = Object.keys(engines).filter(function (id) { return !engines[id].local; });
  var worst = live.length ? "synced" : "device", each = {};
  live.forEach(function (id) { var s = each[id] = engines[id].status(); if (ORDER.indexOf(s) < ORDER.indexOf(worst)) worst = s; });
  var now = marker && marker.signedOut ? "signedout" : worst, seen = now + JSON.stringify(each);
  if (seen === showStatus.last) return;
  showStatus.last = seen;
  setAccount({ status: now, guildStatus: each });
  if (!joining) renderChrome();
}

function connectAll() { Object.keys(engines).forEach(function (id) { engines[id].connect(); }); }

// Starts the guilds the server lists and drops local copies of guilds this account has left.
function matchGuilds(list) {
  marker.guilds = list.map(function (g) { return { id: g.id, name: g.name, color: g.color, role: g.role, personal: g.personal, guildmaster: g.guildmaster || "" }; });
  // An open guild this account has left falls back to the personal guild.
  if (marker.open && marker.open !== ALL_GUILDS && !list.some(function (g) { return g.id === marker.open; })) { marker.open = ""; setGuildView(""); }
  writeMarker();
  publishGuilds();
  var listed = {};
  list.forEach(function (g) { listed[g.id] = true; if (!engines[g.id]) startEngine(g.id, null); });
  var dropped = Object.keys(engines).filter(function (id) { return !listed[id] && id !== marker.personal; });
  dropped.forEach(function (id) { engines[id].close(); delete engines[id]; forgetGuild(store, id); });
  if (dropped.length && !joining) applyRemote();
}

// Takes the engines' copies as the page's data and releases the held saves.
function takeEngines(local) {
  setGuildView(marker.open || "");
  setState(stateFromEngines(local));
  lastDocs = docsFromState(state, sharedIds());
  useSyncSave(syncSave);
  autoVault(); purgeBin(); save();
  renderAll();
}

function bootSignedIn() {
  store = openStore(idbBackend());
  var someoneElse = false;
  setAccount({ status: "connecting", signOut: signOut, user: marker.user || null });
  return savedGuildIds(store).then(function (ids) {
    return Promise.all(ids.map(function (id) { return loadGuild(store, id).then(function (saved) { return [id, saved]; }); }));
  }).then(function (pairs) {
    pairs.forEach(function (p) { startEngine(p[0], p[1]); });
    if (!engines[marker.personal]) startEngine(marker.personal, null);
    takeEngines({ settings: storedDevice() });
    // A free plan's copy turns local at once, even offline; syncing starts only once the server says paid.
    if (!paid()) fitPersonal();
    publishGuilds(); renderChrome();
    return api("/api/me");
  }).then(function (r) {
    var user = r.body && r.body.user;
    if (r.body && "user" in r.body && !user) { marker.signedOut = true; rememberUser(null); showStatus(); return null; }
    if (user && user.id !== marker.userId) { someoneElse = true; otherAccount(); return null; }
    marker.signedOut = false;
    if (user) rememberUser(user);
    return api("/api/guilds").then(function (g) { return g.ok && g.body && g.body.guilds ? g.body : null; });
  }, function () { return null; }).then(function (body) {
    if (someoneElse) return;
    // An invite waits until any question about what to sync has been answered.
    var settled = body ? takeGuilds(body) : Promise.resolve();
    if (!marker.signedOut) { connectAll(); settled.then(inviteSignedIn); }
    else inviteSignedOut();
    showStatus(); renderChrome();
  }).catch(function () {
    // The local copies couldn't be read; the page stays held rather than showing or uploading the wrong data.
    notify("This device’s synced copy couldn’t be opened. Reload the page to try again.", null, "problem");
  });
}

function isEmptyDoc(doc) {
  var colls = doc.colls || {};
  return !Object.keys(colls).some(function (k) { return colls[k].length; }) && !(doc.root && doc.root.me);
}

function waitForFirst(id) {
  return new Promise(function (resolve, reject) {
    var t = window.setTimeout(function () { delete waiting[id]; reject(new Error("timeout")); }, FIRST_SYNC_MS);
    waiting[id] = function () { window.clearTimeout(t); resolve(); };
  });
}

// Both the account and this device have quests: use the account's (after a backup file) or add this device's.
function askHowToJoin(device, laterHint) {
  return new Promise(function (resolve) {
    openModal("Your account already has quests", function (body) {
      body.appendChild(el("p", { "class": "first" }, "This device has quests of its own, and so does your account. Choose what to keep."));
      var msg = el("p", { "class": "msg", role: "status" });
      var acts = el("div", { "class": "actions" });
      var later = el("button", { type: "button", "class": "small", title: laterHint || "Stay signed out for now" }, "Not now");
      var add = el("button", { type: "button", "class": "small", title: "Keep both sets of quests" }, "Add this device’s quests to my account");
      var use = el("button", { type: "button", "class": "small", title: "Save this device’s quests to a file, then use your account’s" }, "Use my account’s quests");
      on(later, "click", function () { closeModal(); resolve(null); });
      on(add, "click", function () { closeModal(); resolve("merge"); });
      on(use, "click", function () {
        var name = "sidequest-backup-" + iso(TODAY) + ".json";
        saveFile(name, backupJSON(device), "application/json", "Sidequest backup", ".json", function () { closeModal(); resolve("take"); }).then(function (r) {
          if (r !== "manual") { closeModal(); resolve("take"); }
        }).catch(function () { msg.textContent = "The backup wasn’t saved, so nothing has changed yet."; });
      });
      body.appendChild(el("p", { "class": "hint" }, "Using your account’s quests saves this device’s quests to a backup file first."));
      acts.appendChild(later); acts.appendChild(add); acts.appendChild(use);
      body.appendChild(acts); body.appendChild(msg);
    }, { noClose: true });
  });
}

function firstSignIn(user) {
  joining = true;
  setAccount({ status: "connecting", user: user, signOut: signOut });
  var local = JSON.parse(JSON.stringify(state)), personal = null;
  var aside = readJSON(asideKey(user.id));
  var copy = signInCopy(user.id, local, docsFromState(local, [])[""], readJSON(KEPT_KEY), aside, blankDevice());
  var device = copy.device;
  // Adds this account's set-aside copy to what is on the device.
  function withAside() {
    var held = normalize(stateFromDocs(aside.copy, {}, device));
    return isSampleOrBlank(device) ? held : normalize(mergeDevice(held, device));
  }
  return api("/api/guilds").then(function (g) {
    if (!g.ok || !g.body || !g.body.guilds) throw new Error("guilds");
    personal = g.body.guilds.filter(function (x) { return x.personal; })[0];
    marker = { userId: user.id, user: userCard(user), personal: personal.id, open: "", guilds: [], plan: g.body.plan, unseen: {} };
    store = openStore(idbBackend());
    return clearAll(store).then(function () {
      // Free: this device's copy is the Personal Sidequest, stored before the signed-out save is cleared.
      if (!paid()) {
        if (aside && aside.copy) device = withAside();
        startEngine(personal.id, { local: personalDoc(device), anchor: copy.anchor });
        return engines[personal.id].save().then(function () { return g.body.guilds; });
      }
      // A set-aside copy that never synced joins as this device's quests.
      if (aside && aside.copy && !aside.base) device = withAside();
      startEngine(personal.id, null);
      var first = waitForFirst(personal.id);
      engines[personal.id].connect();
      return first.then(function () { return g.body.guilds; });
    });
  }).then(function (list) {
    if (!paid()) return ["local", list];
    var acct = engines[personal.id].display();
    if (isEmptyDoc(acct)) return ["upload", list];
    if (copy.settled || isSampleOrBlank(device)) return ["take", list];
    return askHowToJoin(device).then(function (how) { return [how, list]; });
  }).then(function (pick) {
    var how = pick[0];
    if (!how) { Object.keys(engines).forEach(function (id) { engines[id].close(); }); engines = {}; joining = false; setAccount({ status: "local", user: null }); renderChrome(); return; }
    // The other account's copy may be its only one, so sign-in stops unless it is safely set aside.
    if (copy.setAside) {
      try { window.localStorage.setItem(asideKey(copy.setAside.userId), JSON.stringify(copy.setAside)); }
      catch (err) { throw { room: true }; }
    }
    var e = engines[personal.id];
    if (how === "upload") e.update(docsFromState(device, [])[""]);
    if (how === "merge") e.update(docsFromState(mergeDevice(stateFromDocs(e.display(), {}, device), device), [])[""]);
    // Edits made signed out, or never sent, go to the account like any other offline edits.
    var sent = how === "local" ? 0 : copy.replay.reduce(function (n, r) { return n + e.push(editsSince(r.base, r.copy, e.display())); }, 0);
    // The local-only save stays aside under another key, in case it is ever needed by hand.
    try {
      var raw = window.localStorage.getItem(KEY2);
      if (raw) window.localStorage.setItem(KEY2 + "-before-sign-in", raw);
      window.localStorage.removeItem(KEY2);
      window.localStorage.removeItem(asideKey(user.id));
      forgetKeptCopy();
    } catch (err) { /* no room */ }
    writeMarker();
    matchGuilds(pick[1]);
    joining = false;
    takeEngines(device);
    connectAll();
    showStatus(); renderChrome();
    notify(how === "local" ? "Signed in. Your Personal Sidequest stays on this device." : how === "take" && !sent ? "Signed in. Your account’s quests are here." : "Signed in. Your quests now sync.");
    inviteSignedIn();
  }).catch(function (err) {
    Object.keys(engines).forEach(function (id) { engines[id].close(); });
    engines = {}; marker = null; joining = false;
    setAccount({ status: "local", user: null }); renderChrome();
    notify(err && err.room ? "This device doesn’t have enough room to set aside another account’s quests, so you haven’t been signed in."
      : "Sidequest couldn’t reach the server to sign you in. Your quests are still on this device.", null, "problem");
  });
}

// The page's data reduced to the personal guild, for a copy kept after signing out.
function personalOnly(s) { return normalize(stateFromDocs(docsFromState(s, [])[""], {}, s)); }

// Records whose copy stays here and what the server last confirmed, to find later edits.
function tagCopy(userId, confirmed) {
  var base = confirmed && confirmed.seq !== null ? personalDoc(personalState(confirmed.base)) : null;
  // A copy that doesn't sync is the only one, which a later sign-in needs to know.
  var local = !!(confirmed && confirmed.local);
  try { window.localStorage.setItem(KEPT_KEY, JSON.stringify({ userId: userId, base: base, local: local })); }
  catch (e) { window.localStorage.setItem(KEPT_KEY, JSON.stringify({ userId: userId, local: local })); }
}

// Removes the synced data; `tag` marks the Personal Sidequest left here with its account.
function leave(keep, callServer, tag) {
  flushLocal();
  var userId = marker.userId;
  // Nothing is removed unless the server ends the session, or the next load would sign back in.
  var signedOut = callServer ? api("/api/auth/sign-out", {}).then(function (r) { if (!r.ok) throw new Error("sign-out"); }) : Promise.resolve();
  return signedOut.then(function () {
    var confirmed = engines[marker.personal] ? engines[marker.personal].dump() : null;
    Object.keys(engines).forEach(function (id) { engines[id].close(); });
    var kept = keep ? personalOnly(state) : normalize({ quests: [], tasks: [], decisions: [], workshop: [], jobs: [], hist: {}, settings: deviceSettings(state) });
    stopSyncSave(); clearGuildView();
    try {
      window.localStorage.setItem(KEY2, JSON.stringify(kept));
      if (tag) tagCopy(userId, confirmed);
      else { forgetKeptCopy(); window.localStorage.removeItem(asideKey(userId)); }
      window.localStorage.removeItem(ACCOUNT_KEY);
      window.localStorage.removeItem(DEVICE_KEY);
    } catch (e) { /* no room */ }
    return clearAll(store).then(function () { window.location.reload(); });
  }, function () {
    notify("Sidequest couldn’t reach the server, so you’re still signed in. Try again when you’re online.", null, "problem");
  });
}

function unsentCount() { return Object.keys(engines).reduce(function (n, id) { return n + engines[id].pendingCount(); }, 0); }

// Leaves at once, unless changes haven't reached the server: then it asks first.
function leaveUnlessUnsent(title, outcome, label, hint, callServer) {
  flushLocal();
  var n = unsentCount();
  if (!n) { leave(true, callServer, true); return; }
  openModal(title, function (body) {
    body.appendChild(el("p", { "class": "first" }, n + (n === 1 ? " change hasn’t" : " changes haven’t") + " reached the server yet. " + outcome(n === 1)));
    var acts = el("div", { "class": "actions" });
    acts.appendChild(on(el("button", { type: "button", "class": "small", title: "Cancel" }, "Cancel"), "click", closeModal));
    acts.appendChild(on(el("button", { type: "button", "class": "small dangerfill", title: hint }, label), "click", function () { closeModal(); leave(true, callServer, true); }));
    body.appendChild(acts);
  });
}

function signOut() {
  leaveUnlessUnsent("Sign out?", function () { return "Changes in shared guilds are lost if you sign out now."; }, "Sign out", "Sign out on this device", true);
}

// The browser is signed in as someone else: this device's synced data belongs to the earlier account.
function otherAccount() {
  leaveUnlessUnsent("Signed in as a different account", function (one) {
    return (one ? "It was" : "They were") + " made while signed in to another account, and its unsynced guild changes will be lost if you continue. To sync " + (one ? "it" : "them") + ", sign in to that account again.";
  }, "Continue", "Continue with this account", false);
}

// An invite link (/join/<token>) arrives as ?invite=; it is kept until it's handled, so signing in first doesn't lose it.
var INVITE_KEY = "sidequest-invite";
function takeInviteFromUrl() {
  try {
    var q = new URLSearchParams(window.location.search), t = q.get("invite");
    if (!t) return;
    window.localStorage.setItem(INVITE_KEY, t);
    q.delete("invite");
    window.history.replaceState(null, "", window.location.pathname + (q.toString() ? "?" + q : "") + window.location.hash);
  } catch (e) { /* no storage: the link can be opened again */ }
}
function pendingInvite() { try { return window.localStorage.getItem(INVITE_KEY); } catch (e) { return null; } }
function dropInvite() { try { window.localStorage.removeItem(INVITE_KEY); } catch (e) { /* ignore */ } }

function previewInvite(token) {
  return api("/api/invites/preview?token=" + encodeURIComponent(token)).then(function (r) { return r.ok ? r.body : { error: (r.body && r.body.message) || "That invite link isn\u2019t valid." }; }, function () { return { error: OFFLINE }; });
}
var GONE = { expired: "This invite has expired.", revoked: "This invite was canceled.", used: "This invite was already used." };
function inviteNote(title, text) {
  openModal(title, function (body) {
    body.appendChild(el("p", { "class": "first" }, text));
    var acts = el("div", { "class": "actions" });
    acts.appendChild(on(el("button", { type: "button", "class": "small", title: "Close" }, "Close"), "click", closeModal));
    body.appendChild(acts);
  });
}

// Signed out: the invite waits while the person signs in or makes an account.
function inviteSignedOut() {
  var token = pendingInvite();
  if (!token) return;
  previewInvite(token).then(function (p) {
    if (p.error || p.status !== "ok") { dropInvite(); inviteNote("Invite", p.error || GONE[p.status] + " Ask the sender for a new link."); return; }
    openModal("Join " + p.guild.name + "?", function (body) {
      body.appendChild(el("p", { "class": "first" }, "You\u2019re invited to join " + p.guild.name + (p.guild.guildmaster ? ", led by " + p.guild.guildmaster : "") + ". Sign in or create an account to join. The invite waits here until you come back."));
      var acts = el("div", { "class": "actions" });
      acts.appendChild(on(el("button", { type: "button", "class": "small", title: "Close without joining" }, "Not now"), "click", function () { dropInvite(); closeModal(); }));
      acts.appendChild(el("a", { "class": "btnlink small", href: "join.html", title: "Create a Sidequest account" }, "Create account"));
      acts.appendChild(el("a", { "class": "btnlink small primary", href: "signin.html", title: "Sign in to join" }, "Sign in"));
      body.appendChild(acts);
    });
  });
}

// Signed in: shows the guild and its Guildmaster, then joins and opens it.
function inviteSignedIn() {
  var token = pendingInvite();
  if (!token) return;
  previewInvite(token).then(function (p) {
    if (p.error || p.status !== "ok") { dropInvite(); inviteNote("Invite", p.error || GONE[p.status] + " Ask the sender for a new link."); return; }
    if (engines[p.guild.id]) { dropInvite(); switchGuild(p.guild.id); notify("You\u2019re already in " + p.guild.name + "."); return; }
    openModal("Join " + p.guild.name + "?", function (body) {
      body.appendChild(el("p", { "class": "first" }, (p.guild.guildmaster ? p.guild.guildmaster + " invited you to " : "You\u2019re invited to ") + p.guild.name + ". Its quests will sync to your devices, and you can leave at any time from Options."));
      var msg = el("p", { "class": "msg", role: "alert" });
      var acts = el("div", { "class": "actions" });
      acts.appendChild(on(el("button", { type: "button", "class": "small", title: "Close without joining" }, "Not now"), "click", function () { dropInvite(); closeModal(); }));
      var join = el("button", { type: "button", "class": "small primary", title: "Join " + p.guild.name }, "Join " + p.guild.name);
      on(join, "click", function () {
        join.disabled = true;
        api("/api/invites/accept", { token: token }).then(function (r) {
          if (r.status === 402) { join.disabled = false; msg.textContent = "A free plan can join one guild by invite. More come with the paid plan, on the account page."; return; }
          if (!r.ok || !r.body || !r.body.guild) { join.disabled = false; msg.textContent = (r.body && r.body.message) || "Joining didn\u2019t work. Try again."; return; }
          dropInvite(); closeModal();
          refreshGuilds().then(function () {
            if (engines[p.guild.id]) engines[p.guild.id].connect();
            switchGuild(p.guild.id);
            notify("You joined " + p.guild.name + ".");
          });
        }, function () { join.disabled = false; msg.textContent = OFFLINE; });
      });
      acts.appendChild(join);
      body.appendChild(acts); body.appendChild(msg);
    }, { noClose: true });
  });
}

function boot() {
  takeInviteFromUrl();
  marker = accountMarker();
  if (marker) { bootSignedIn(); return; }
  api("/api/me").then(function (r) {
    if (!r.body || !("user" in r.body)) return; // No sync server here, so no account features.
    if (r.body.user) { firstSignIn(r.body.user); return; }
    setAccount({ status: "local", signInUrl: "signin.html" });
    renderChrome();
    inviteSignedOut();
  }, function () { /* offline or no server: stay local */ });
}

window.addEventListener("online", function () { Object.keys(engines).forEach(function (id) { engines[id].wake(); }); });
window.addEventListener("focus", function () { Object.keys(engines).forEach(function (id) { engines[id].wake(); }); });
window.addEventListener("pagehide", function () { if (typingTimer) { window.clearTimeout(typingTimer); flushLocal(); } });
document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden" && typingTimer) { window.clearTimeout(typingTimer); flushLocal(); } });

// After app.js has drawn its first frame.
Promise.resolve().then(function () { window.setTimeout(boot, 0); });
