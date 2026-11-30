// The sync client (app/sync.js) against the real server change log, over fake sockets: comparison, ordering,
// offline edits from two devices, rejected edits, big uploads, unsent edits surviving a reload, and storage.
const { DatabaseSync } = require("node:sqlite");

let fails = 0;
const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const NOW = 1800000000000;

async function main() {
  const S = await import("../app/sync.js");
  const ST = await import("../app/storage.js");
  const C = await import("../server/src/changelog.js");
  const P = await import("../server/src/sync-protocol.js");

  function makeStore() {
    const raw = new DatabaseSync(":memory:");
    const store = {
      all: (q, ...a) => raw.prepare(q).all(...a),
      run: (q, ...a) => { raw.prepare(q).run(...a); },
      tx: (fn) => { raw.exec("BEGIN"); try { const r = fn(); raw.exec("COMMIT"); return r; } catch (e) { raw.exec("ROLLBACK"); throw e; } }
    };
    C.initSchema(store);
    return store;
  }

  // Messages are delivered through one queue, so tests control when the network moves.
  const queue = [];
  // Saves resolve as promises, so each round also lets pending promise callbacks run.
  // `busy` counts encryption still running, which finishes outside the promise queue.
  let busy = 0;
  async function drain() {
    const until = Date.now() + 20000;
    while (Date.now() < until) {
      let guard = 0;
      while (queue.length && guard++ < 100000) queue.shift()();
      await new Promise((r) => setImmediate(r));
      if (!queue.length && !busy) return;
    }
    throw new Error("the network never settled");
  }
  const deliver = (sock, m) => queue.push(() => { if (sock.open && sock.onmessage) sock.onmessage({ data: JSON.stringify(m) }); });

  function makeServer() { return { store: makeStore(), sockets: new Set() }; }
  function socketFor(server) {
    return () => {
      const sock = { open: true, session: { userId: "u1", role: "guildmaster", personal: true, device: null } };
      sock.send = (raw) => {
        if (!sock.open) throw new Error("closed");
        queue.push(() => {
          if (!sock.open) return;
          const out = P.onMessage(server.store, sock.session, raw, NOW);
          sock.session = out.session;
          out.replies.forEach((r) => deliver(sock, r));
          out.broadcast.forEach((b) => server.sockets.forEach((o) => { if (o.session.device) deliver(o, b); }));
        });
      };
      sock.close = () => { if (!sock.open) return; sock.open = false; server.sockets.delete(sock); queue.push(() => sock.onclose && sock.onclose({ code: 1000 })); };
      sock.drop = () => { sock.open = false; server.sockets.delete(sock); sock.onclose && sock.onclose({ code: 1006 }); };
      server.sockets.add(sock);
      queue.push(() => sock.onopen && sock.onopen());
      return sock;
    };
  }
  const noTimers = { set: () => 0, clear: () => {} };
  function client(server, extra) {
    let sock = null;
    const factory = socketFor(server);
    const sync = S.createGuildSync(Object.assign({ device: "device-" + Math.random().toString(36).slice(2, 10), timers: noTimers, socket: () => (sock = factory()) }, extra));
    sync.sock = () => sock;
    return sync;
  }

  function baseState() {
    return {
      v: 5, start: "2026-11-02", days: 7, hist: {}, hand: [], pins: [],
      quests: [], tasks: [], decisions: [], workshop: [], bin: [], jobs: [],
      settings: { blockWord: "Sprint", wipLimit: 0, binDays: 30, theme: "auto", lastBackup: "", since: "2026-11-01", brandmark: "", audio: true, contact: { name: "", email: "" }, seenVersion: "1.5.0" }
    };
  }
  const q = (id, name, extra) => Object.assign({ id: id, name: name || id, status: "active", notes: "" }, extra);

  // A free plan's Personal Sidequest: held on the device, sent nowhere.
  {
    const store = ST.openStore(ST.memoryBackend());
    const start = S.docsFromState(Object.assign(baseState(), { quests: [q("a")] }), [])[""];
    const copy = S.createLocalCopy({ saved: { local: start, anchor: null }, onPersist: (p) => ST.saveGuild(store, "g", p) });
    await copy.save();
    const next = S.docsFromState(Object.assign(baseState(), { quests: [q("a", "Renamed"), q("b")] }), [])[""];
    copy.push(S.diffDocs(start, next));
    ok(S.deepEqual(copy.display().colls.quests.map((x) => x.name), ["Renamed", "b"]), "a local copy applies edits");
    ok(copy.status() === "device" && copy.pendingCount() === 0 && copy.dump().seq === null && copy.local === true, "a local copy has nothing waiting to send");
    await new Promise((r) => setImmediate(r));
    const saved = await ST.loadGuild(store, "g");
    const again = S.createLocalCopy({ saved: saved });
    ok(S.deepEqual(again.display().colls.quests.map((x) => x.name), ["Renamed", "b"]), "a local copy survives a reload");
    const anchored = S.createLocalCopy({ saved: { local: next, anchor: start } });
    ok(anchored.dump().seq === 0 && S.deepEqual(anchored.dump().base, start), "a copy that synced before keeps what the server held");

    const blank = baseState(), mineDoc = start;
    const never = { userId: "u1", base: null, local: true };
    const other = S.signInCopy("u2", baseState(), mineDoc, never, null, blank);
    ok(other.device === blank && other.setAside && other.setAside.userId === "u1" && other.setAside.copy === mineDoc, "another account sets aside a copy that never synced, changed or not");
    const synced = S.signInCopy("u2", baseState(), start, { userId: "u1", base: start, local: true }, null, blank);
    ok(!!synced.setAside, "another account sets aside a local copy even with no changes");
    const back = S.signInCopy("u1", baseState(), blank, { userId: "u2", base: null, local: true }, { userId: "u1", base: null, copy: mineDoc }, blank);
    ok(back.replay.length === 0 && back.anchor === null, "a never-synced copy set aside is not replayed as edits");
    ok(S.signInCopy("u1", baseState(), next, { userId: "u1", base: start, local: true }, null, blank).anchor === start, "the account's own copy keeps its anchor");
  }
  const strip = (doc) => {
    const colls = {};
    Object.keys(doc.colls || {}).forEach((k) => { if (doc.colls[k].length) colls[k] = doc.colls[k]; });
    return { root: doc.root, colls: colls };
  };
  const serverDoc = (server) => { const s = C.snapshot(server.store); return strip({ root: s.root, colls: s.colls }); };
  const roundTrip = (a, b) => { const d = JSON.parse(JSON.stringify(a)); S.diffDocs(a, b).forEach((c) => S.applyChange(d, c)); return S.deepEqual(strip(d), strip(b)); };

  // --- The document mapping ---
  {
    const s = baseState();
    s.jobs = [{ id: "j1", text: "Buy milk" }];
    s.settings.brandmark = "data:image/png;base64,AAAA";
    const personal = S.docFromState(s, true), shared = S.docFromState(s, false);
    ok(personal.colls.errands.length === 1 && !("errands" in shared.colls), "errands go only to the personal guild");
    ok(!shared.root.me && personal.root.me.settings.audio === true, "person settings go only to the personal guild");
    ok(personal.root.guild.settings.blockWord === "Sprint" && !("blockWord" in personal.root.me.settings), "guild settings sit with the guild");
    ok(!("theme" in personal.root.me.settings) && !("lastBackup" in personal.root.me.settings) && !("since" in personal.root.me.settings), "device settings never sync");
    ok(personal.colls.files[0].data === s.settings.brandmark && !("brandmark" in personal.root.me.settings), "the brandmark is its own record");
    const local = baseState(); local.settings.theme = "dark"; local.settings.lastBackup = "2026-11-20";
    const back = S.stateFromDoc(personal, local);
    ok(back.settings.theme === "dark" && back.settings.lastBackup === "2026-11-20", "device settings come from this device");
    ok(back.settings.brandmark === s.settings.brandmark && back.jobs.length === 1 && back.settings.blockWord === "Sprint", "state comes back from the document");
  }

  // --- Every guild's document from the whole state, and back ---
  {
    const s = baseState();
    s.quests = [q("p1", "Mine"), q("w1", "Work quest", { guild: "work" })];
    s.tasks = [{ id: "t1", questId: "p1", what: "a", steps: [{ id: "s1" }] }, { id: "t2", questId: "w1", what: "b", steps: [{ id: "s2" }] }];
    s.decisions = [{ id: "d1", step: "s1", q: "?" }, { id: "d2", step: "s2", q: "?" }];
    s.bin = [{ id: "b1", kind: "quest", guild: "work", data: {} }, { id: "b2", kind: "idea", guild: "", data: {} }];
    s.workshop = [{ id: "i1", text: "Idea" }];
    s.jobs = [{ id: "j1", text: "Milk" }];
    s.guildMeta = { work: { start: "2026-10-01", days: 14, hist: { "2026-11-01": [2, 1] }, blockWord: "Week", wipLimit: 3, binDays: 7 } };
    const docs = S.docsFromState(s, ["work"]);
    const ids = (d, c) => (d.colls[c] || []).map((x) => x.id).join(",");
    ok(ids(docs[""], "quests") === "p1" && ids(docs.work, "quests") === "w1", "quests split by guild tag");
    ok(ids(docs[""], "tasks") === "t1" && ids(docs.work, "tasks") === "t2" && ids(docs.work, "decisions") === "d2", "tasks and decisions follow their quest");
    ok(ids(docs.work, "bin") === "b1" && ids(docs[""], "bin") === "b2", "Bin entries follow their guild");
    ok(!docs.work.colls.errands && !docs.work.colls.ideas && ids(docs[""], "ideas") === "i1", "ideas and errands stay personal");
    ok(docs.work.root.guild.days === 14 && docs.work.root.guild.settings.blockWord === "Week" && !docs.work.root.me, "a shared guild carries its own values and no personal ones");
    const back = S.stateFromDocs(docs[""], { work: docs.work }, s);
    ok(back.quests.map((x) => x.id + ":" + (x.guild || "")).join(",") === "p1:,w1:work" && back.tasks.length === 2 && back.decisions.length === 2, "the state comes back with tags");
    ok(back.guildMeta.work.days === 14 && back.guildMeta.work.hist["2026-11-01"][0] === 2, "shared guild values come back");
    const dev = baseState(); dev.quests = [q("x1", "Mine"), q("p1", "Mine")]; dev.workshop = [{ id: "i9", text: "New idea" }]; dev.jobs = [{ id: "j1", text: "Milk" }];
    const merged = S.mergeDevice(back, dev);
    ok(merged.quests.filter((x) => x.id === "x1")[0].name === "Mine (2)" && merged.quests.filter((x) => x.id === "p1").length === 1, "merging renames a clashing quest and skips one already there");
    ok(merged.workshop.length === 2 && merged.jobs.length === 1, "merging adds new ideas and keeps errands unique");
  }

  // --- The comparison ---
  {
    const a = { root: { guild: { hist: { d1: [3, 2] } } }, colls: { quests: [q("a"), q("b"), q("c"), q("d")] } };
    const b = { root: { guild: { hist: { d1: [3, 2], d2: [3, 1] } } }, colls: { quests: [q("b"), q("c"), q("d"), q("a")] } };
    const list = S.diffDocs(a, b);
    ok(list.length === 2 && list.some((c) => c.type === "move" && c.id === "a" && c.after === "d"), "moving the first record to the end is one move");
    ok(list.some((c) => c.type === "set" && c.path.join("/") === "guild/hist/d2"), "a new history day is one small set");
    const c = { root: {}, colls: { quests: [q("x"), q("b", "Renamed"), q("d"), q("n")] } };
    ok(roundTrip(a, c), "create, remove, rename, and reorder rebuild the same document");
    const d = { root: {}, colls: { quests: [q("a", "a", { due: "2026-12-01" })] } }, e = { root: {}, colls: { quests: [q("a")] } };
    const un = S.diffDocs(d, e);
    ok(un.length === 1 && un[0].type === "unset" && un[0].path[0] === "due", "a field taken away is unset");
    ok(S.diffDocs(a, JSON.parse(JSON.stringify(a))).length === 0, "an unchanged document makes no changes");
    const shuffled = { root: {}, colls: { quests: [q("d"), q("b"), q("a"), q("c")] } };
    ok(roundTrip(a, shuffled), "any reordering rebuilds the same order");
  }

  // --- Two devices ---
  {
    const server = makeServer();
    const A = client(server), B = client(server);
    A.connect(); B.connect(); await drain();
    ok(A.status() === "synced" && B.status() === "synced", "both devices connect and sync");
    let doc = A.display(); doc.colls.quests = [q("q1", "Paint the shed")];
    A.update(doc); await drain();
    ok(B.display().colls.quests[0].name === "Paint the shed", "a quest made on one device appears on the other");
    ok(A.pendingCount() === 0 && A.status() === "synced", "the sender's queue empties once the server confirms");

    // Both go offline and edit different fields of the same quest.
    A.sock().drop(); B.sock().drop();
    let da = A.display(); da.colls.quests[0].name = "Paint the big shed"; A.update(da);
    let db = B.display(); db.colls.quests[0].notes = "Two coats"; B.update(db);
    A.wake(); B.wake(); await drain();
    const qa = A.display().colls.quests[0], qb = B.display().colls.quests[0];
    ok(qa.name === "Paint the big shed" && qa.notes === "Two coats" && S.deepEqual(qa, qb), "offline edits to different fields both survive");
    ok(S.deepEqual(strip(A.display()), serverDoc(server)), "the device matches the server");

    // Same field: the edit the server takes last wins on both devices.
    A.sock().drop(); B.sock().drop();
    da = A.display(); da.colls.quests[0].name = "From A"; A.update(da);
    db = B.display(); db.colls.quests[0].name = "From B"; B.update(db);
    A.wake(); await drain(); B.wake(); await drain();
    ok(A.display().colls.quests[0].name === "From B" && B.display().colls.quests[0].name === "From B", "the later save of the same field wins everywhere");

    // A deletes the quest while B, offline, edits it: the edit is refused and B lets the quest go.
    B.sock().drop();
    da = A.display(); da.colls.quests = []; A.update(da); await drain();
    db = B.display(); db.colls.quests[0].notes = "Three coats"; B.update(db);
    B.wake(); await drain();
    ok(B.display().colls.quests.length === 0 && B.pendingCount() === 0, "an edit to a quest deleted elsewhere is dropped");

    // A new record placed after one deleted elsewhere still arrives, last in the list.
    da = A.display(); da.colls.quests = [q("k1"), q("k2")]; A.update(da); await drain();
    B.sock().drop();
    da = A.display(); da.colls.quests = [q("k2")]; A.update(da); await drain();
    db = B.display(); db.colls.quests = [q("k1"), q("n1"), q("k2")]; B.update(db);
    B.wake(); await drain();
    const ids = A.display().colls.quests.map((x) => x.id).join(",");
    ok(ids === "k2,n1" && S.deepEqual(strip(B.display()), serverDoc(server)), "a record placed after a deleted one is kept, not lost");
  }

  // --- Rejections are reported ---
  {
    const server = makeServer();
    const seen = [];
    const A = client(server, { onReject: (list) => seen.push(...list) });
    A.connect(); await drain();
    let doc = A.display(); doc.colls.quests = [q("big", "x".repeat(400000))]; A.update(doc); await drain();
    ok(seen.length === 1 && seen[0].reason === "too_big" && (A.display().colls.quests || []).length === 0, "a change the server refuses is reported and undone");
  }

  // --- A first upload bigger than one push ---
  {
    const server = makeServer();
    const A = client(server);
    const s = baseState();
    for (let i = 0; i < 450; i++) s.tasks.push({ id: "t" + i, what: "Task " + i, quest: "q1" });
    A.update(S.docFromState(s, true));
    A.connect(); await drain();
    ok(A.pendingCount() === 0 && (C.snapshot(server.store).colls.tasks || []).length === 450, "450 tasks upload in several pushes");
    const order = C.snapshot(server.store).colls.tasks.map((t) => t.id);
    ok(order[0] === "t0" && order[449] === "t449", "the upload keeps the order");
    const B = client(server); B.connect(); await drain();
    ok(B.display().colls.tasks.length === 450, "a new device gets everything");
  }

  // --- Offline edits stay small and survive a reload ---
  {
    const server = makeServer(), store = ST.openStore(ST.memoryBackend());
    const A = client(server, { onPersist: (parts) => ST.saveGuild(store, "g1", parts) });
    A.connect(); await drain();
    let doc = A.display(); doc.colls.quests = [q("q1")]; A.update(doc); await drain();
    A.sock().drop();
    for (let i = 0; i < 30; i++) { doc = A.display(); doc.colls.quests[0].notes = "draft " + i; A.update(doc); }
    ok(A.pendingCount() === 1, "thirty saves of one field while offline queue as one edit");
    A.close(); await drain();
    const again = client(server, { saved: await ST.loadGuild(store, "g1") });
    ok(again.device === A.device && again.display().colls.quests[0].notes === "draft 29", "unsent edits come back after a reload");
    again.connect(); await drain();
    doc = again.display(); doc.colls.quests[0].name = "After reload"; again.update(doc); await drain();
    const sq = C.snapshot(server.store).colls.quests[0];
    ok(sq.notes === "draft 29" && sq.name === "After reload", "edits after a reload are not mistaken for duplicates");
  }

  // --- A device far behind gets a snapshot and keeps its own edits ---
  {
    const server = makeServer();
    const store = ST.openStore(ST.memoryBackend());
    const A = client(server), B = client(server, { onPersist: (parts) => ST.saveGuild(store, "g2", parts) });
    A.connect(); B.connect(); await drain();
    let doc = A.display(); doc.colls.quests = [q("q1")]; A.update(doc); await drain();
    B.close();
    for (let i = 0; i < 5; i++) { doc = A.display(); doc.colls.quests[0].name = "v" + i; A.update(doc); await drain(); }
    C.compact(server.store, NOW + 1);
    await drain();
    const B2 = client(server, { saved: await ST.loadGuild(store, "g2") });
    let mine = B2.display(); mine.colls.quests[0].notes = "offline note"; B2.update(mine);
    B2.connect(); await drain();
    const got = B2.display().colls.quests[0];
    ok(got.name === "v4" && got.notes === "offline note", "after the log is compacted, a late device catches up and keeps its edit");
  }

  // --- An edit is saved on the device before it is sent ---
  {
    const server = makeServer();
    let release = null;
    const A = client(server, { onPersist: () => new Promise((r) => { release = r; }) });
    A.connect(); await drain();
    const doc = A.display(); doc.colls.quests = [q("q1")]; A.update(doc); await drain();
    ok(!(C.snapshot(server.store).colls.quests || []).length && A.pendingCount() === 1, "an edit waits until its save finishes");
    release(); await drain();
    ok((C.snapshot(server.store).colls.quests || []).length === 1 && A.pendingCount() === 0, "the edit goes once it is saved");
    const B = client(server, { onPersist: () => Promise.reject(new Error("full")), onPersistError: () => { B.failed = true; } });
    B.connect(); await drain();
    const d2 = B.display(); d2.colls.quests[0].name = "Still sent"; B.update(d2); await drain();
    ok(B.failed && C.snapshot(server.store).colls.quests[0].name === "Still sent", "a failed save is reported and the edit still goes to the server");
  }

  // --- The store ---
  {
    const mem = ST.memoryBackend();
    let writes = 0;
    const counted = Object.assign({}, mem, { putMany: (o) => { writes++; return mem.putMany(o); } });
    const store = ST.openStore(counted);
    const p1 = store.put({ a: 1 }), p2 = store.put({ b: 2 }), p3 = store.put({ a: 3 });
    await Promise.all([p1, p2, p3]);
    ok(writes === 2 && (await store.get("a")) === 3 && (await store.get("b")) === 2, "writes made during a write join one more, latest value winning");
    store.put({ c: 1 });
    await store.del(["c"]);
    ok((await store.get("c")) === undefined, "a delete waits for writes already on their way");
    await ST.saveGuild(store, "g-1", { queue: { device: "d1", pending: [], lastN: 4 }, base: { base: { root: {}, colls: {} }, seq: 9 } });
    await ST.saveGuild(store, "g-2", { queue: { device: "d1", pending: [], lastN: 1 } });
    const g1 = await ST.loadGuild(store, "g-1");
    ok(g1.lastN === 4 && g1.seq === 9 && g1.device === "d1", "a guild's queue and copy load back together");
    ok((await ST.loadGuild(store, "nope")) === null, "an unknown guild loads as nothing");
    ok((await ST.savedGuildIds(store)).join(",") === "g-1,g-2", "saved guilds are listed");
    await ST.forgetGuild(store, "g-2");
    ok((await ST.savedGuildIds(store)).join(",") === "g-1", "forgetting a guild removes its copy");
    await ST.clearAll(store);
    ok((await store.keys("")).length === 0, "clearing removes everything");
  }

  // --- The copy sign-out leaves on a device ---
  {
    const q = (id, name, more) => Object.assign({ id: id, name: name, notes: "", hist: {} }, more);
    const doc = (quests, hist) => ({ root: { guild: { hist: hist || {} } }, colls: { quests: quests } });
    const base = doc([q("a", "Alpha"), q("b", "Beta")]);
    const apply = (to, list) => { const d = JSON.parse(JSON.stringify(to)); list.forEach((c) => { if (S.applyChange(d, c)) throw new Error("refused " + JSON.stringify(c)); }); return d; };
    const ids = (d) => d.colls.quests.map((x) => x.id).join("");
    const one = (d, id) => d.colls.quests.filter((x) => x.id === id)[0];

    const mine = doc([q("a", "Alpha", { notes: "offline" }), q("c", "Gamma")]);
    const now = doc([q("a", "Alpha, renamed elsewhere"), q("b", "Beta"), q("d", "Delta")]);
    const after = apply(now, S.editsSince(base, mine, now));
    ok(one(after, "a").notes === "offline", "an edit to an existing quest reaches the account");
    ok(one(after, "a").name === "Alpha, renamed elsewhere", "a field changed only on the account is kept");
    ok(ids(after).split("").sort().join("") === "acd", "a new quest is added, a deleted one goes, and another device's stays");
    ok(!one(apply(doc([]), S.editsSince(base, mine, doc([]))), "a"), "a quest deleted on the account stays deleted");
    const clash = apply(doc([q("z", "gamma")]), S.editsSince(base, mine, doc([q("z", "gamma")])));
    ok(one(clash, "c").name === "Gamma (2)", "a new quest with a taken name gets a number");
    const arrived = doc([q("a", "Alpha"), q("c", "Gamma")]);
    const later = doc([q("a", "Alpha"), q("b", "Beta"), q("c", "Gamma", { notes: "more" })]);
    ok(one(apply(arrived, S.editsSince(base, later, arrived)), "c").notes === "more", "a quest already received takes its later edits");
    const swapped = doc([q("b", "Beta"), q("a", "Alpha")]);
    ok(apply(doc([q("a", "Alpha")]), S.editsSince(base, swapped, doc([q("a", "Alpha")]))).colls.quests.length === 1, "a move beside a deleted quest is left out");
    const histBase = doc([q("a", "Alpha", { hist: { d1: 1 } })]);
    const histMine = doc([q("a", "Alpha", { hist: { d1: 1, d2: 2 }, notes: "x" })], { d2: 2 });
    const histNow = doc([q("a", "Alpha", { hist: { d1: 1, d3: 3 } })], { d3: 3 });
    const merged = apply(histNow, S.editsSince(histBase, histMine, histNow));
    ok(Object.keys(one(merged, "a").hist).sort().join("") === "d1d2d3" && Object.keys(merged.root.guild.hist).sort().join("") === "d2d3", "both sides' history days are kept");

    const local = { name: "local" }, blank = { name: "blank" }, kept = { userId: "u1", base: base };
    const histOnly = doc(base.colls.quests, { d9: 1 });
    let c = S.signInCopy("u1", local, base, kept, null, blank);
    ok(c.settled && !c.replay.length && !c.setAside, "the same account's unchanged copy loads without asking");
    c = S.signInCopy("u1", local, histOnly, kept, null, blank);
    ok(c.settled && !c.replay.length, "history alone isn't an edit");
    c = S.signInCopy("u1", local, mine, kept, null, blank);
    ok(c.settled && c.replay.length === 1 && c.replay[0].copy === mine, "the same account's edits are sent without asking");
    c = S.signInCopy("u2", local, base, kept, null, blank);
    ok(c.device === blank && !c.settled && !c.replay.length && !c.setAside, "another account never receives an unchanged copy");
    c = S.signInCopy("u2", local, mine, kept, null, blank);
    ok(c.device === blank && !c.replay.length && c.setAside.userId === "u1" && c.setAside.copy === mine, "another account's changed copy is set aside for it");
    const aside = { userId: "u1", base: base, copy: mine };
    c = S.signInCopy("u1", local, base, { userId: "u2", base: base }, aside, blank);
    ok(c.device === blank && c.replay[0] === aside, "a returning account gets its set-aside edits");
    c = S.signInCopy("u1", local, base, null, aside, blank);
    ok(c.device === local && !c.settled && c.replay[0] === aside, "quests made signed out are still offered beside them");
    c = S.signInCopy("u1", local, mine, { userId: "u1" }, null, blank);
    ok(c.device === local && !c.settled && !c.replay.length, "a copy without its base is offered as before");
  }

  // --- Encrypted sync ---
  {
    const nodeCrypto = require("node:crypto").webcrypto;
    globalThis.window = { crypto: nodeCrypto, TextEncoder: TextEncoder, TextDecoder: TextDecoder, btoa: btoa, atob: atob };
    const CR = await import("../app/crypto.js");
    const newKey = () => nodeCrypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const k1 = await newKey(), k2 = await newKey();
    const tracked = (cipher) => Object.fromEntries(Object.keys(cipher).map((k) => [k, (...a) => { busy++; return cipher[k](...a).finally(() => { busy--; }); }]));
    const sealed = (server, extra, key, guild) => {
      const errors = [], rejected = [];
      const c = client(server, Object.assign({ cipher: tracked(CR.guildCipher(guild || "g1", { current: "k1", keys: { k1: key || k1 } })), onError: (e) => errors.push(e), onReject: (l) => rejected.push(...l) }, extra));
      c.errors = errors; c.rejected = rejected;
      return c;
    };
    const stored = (server) => JSON.stringify([C.snapshot(server.store), server.store.all("SELECT json FROM log")]);
    const quest = (server, id) => C.snapshot(server.store).colls.quests.filter((x) => x.id === id)[0];
    const same = (a, b) => S.deepEqual(strip(a.display()), strip(b.display()));

    const server = makeServer();
    const A = sealed(server), B = sealed(server);
    const s = baseState();
    s.quests = [q("q1", "Secret garden", { by: "u1", vault: null, notes: "hush hush" }), q("q2", "Second secret", { by: "u1", vault: null })];
    s.tasks = [{ id: "t1", questId: "q1", what: "Dig quietly", steps: [{ id: "s1", text: "Find a spade" }] }];
    s.jobs = [{ id: "j1", text: "Private errand" }];
    s.settings.contact = { name: "Hidden Name", email: "hidden@example.com" };
    s.settings.brandmark = "data:image/png;base64," + "Q".repeat(Math.ceil(150 * 1024 / 3) * 4);
    s.hist = { "2026-11-05": [3, 1] };
    const first = S.docFromState(s, true);
    A.update(first);
    A.connect(); B.connect(); await drain();
    ok(A.status() === "synced" && A.pendingCount() === 0 && !A.rejected.length, "encrypted changes are accepted, a full-size brandmark included");
    ok(S.deepEqual(strip(B.display()), strip(first)), "another device with the key reads the same data");
    const text = stored(server);
    // Short words can turn up by chance in ciphertext, so the ones looked for are long or hold a space.
    ok(!["Secret", "hush hush", "Dig quietly", "a spade", "Private errand", "Hidden", "hidden@", "QQQQQQQQ", "Sprint"].some((w) => text.indexOf(w) >= 0), "the server stores none of the text, in its data or its log");
    const q1 = quest(server, "q1");
    ok(q1.id === "q1" && q1.status === "active" && q1.by === "u1" && q1.vault === null && q1.name.startsWith("e1.k1."), "only ID, status, maker, and an empty vault stay readable");
    ok(Object.keys(C.snapshot(server.store).root.guild.hist)[0] === "2026-11-05", "root objects keep their shape, so history dates stay readable");

    let doc = A.display(); doc.colls.quests[0].vault = { at: "2026-11-30", why: "removed" }; A.update(doc); await drain();
    ok(typeof quest(server, "q1").vault === "string" && B.display().colls.quests[0].vault.why === "removed", "a filled vault field is encrypted");
    doc = A.display(); doc.colls.quests[0].vault = null; A.update(doc); await drain();
    ok(quest(server, "q1").vault === null && B.display().colls.quests[0].vault === null, "taking a quest out of the Vault stays readable to the server");

    B.sock().drop();
    doc = A.display(); doc.colls.quests[0].notes = "from A"; doc.colls.quests.reverse(); A.update(doc); await drain();
    doc = B.display(); doc.colls.quests[0].name = "Renamed by B"; delete doc.colls.tasks[0].steps; doc.root.me.settings.contact.name = "New Name"; B.update(doc);
    B.wake(); await drain();
    const merged = B.display().colls.quests.filter((x) => x.id === "q1")[0];
    ok(same(A, B) && merged.name === "Renamed by B" && merged.notes === "from A" && !B.display().colls.tasks[0].steps, "offline edits, moves, and removed fields merge as before");

    doc = A.display(); doc.colls.quests[0].notes = "v1"; A.update(doc);
    for (const v of ["v2", "v3", "v4"]) { doc = A.display(); doc.colls.quests[0].notes = v; A.update(doc); }
    await drain();
    ok(same(A, B) && B.display().colls.quests[0].notes === "v4" && A.pendingCount() === 0, "edits made while one is being encrypted all arrive, newest last");
    doc = A.display(); doc.colls.quests[0].notes = "dropped mid-send"; A.update(doc);
    A.sock().drop(); A.wake(); await drain();
    ok(same(A, B) && B.display().colls.quests[0].notes === "dropped mid-send" && A.pendingCount() === 0, "a connection lost while encrypting sends again");

    doc = A.display(); doc.colls.quests[0].notes = "x".repeat(400000); A.update(doc); await drain();
    ok(A.rejected.length === 1 && A.rejected[0].reason === "too_big" && A.display().colls.quests[0].notes === "dropped mid-send", "a refused encrypted change is reported and undone");

    // Each of these must stop the device that meets it, leaving both copies as they were.
    async function refuses(label, device) {
      const before = stored(server), shown = JSON.stringify(device.display());
      const waiting = device.pendingCount();
      device.connect(); await drain();
      const stopped = device.errors.join() === "sealed" && device.status() === "offline";
      device.connect(); device.wake(); await drain();
      ok(stopped && device.status() === "offline" && device.errors.length === 1 && stored(server) === before && JSON.stringify(device.display()) === shown && device.pendingCount() === waiting, label);
    }
    const wrong = sealed(server, {}, k2);
    doc = wrong.display(); doc.colls.quests = [q("mine")]; wrong.update(doc);
    await refuses("a wrong key stops syncing, keeps unsent edits, and doesn't retry", wrong);
    await refuses("the right key for another guild opens nothing", sealed(server, {}, k1, "g2"));
    const row = (id) => JSON.parse(server.store.all("SELECT json FROM rec WHERE coll = 'quests' AND id = ?", id)[0].json);
    const put = (id, rec) => server.store.run("UPDATE rec SET json = ? WHERE coll = 'quests' AND id = ?", JSON.stringify(rec), id);
    const good = row("q2");
    put("q2", Object.assign({}, good, { name: row("q1").name }));
    await refuses("a value moved to another record is refused", sealed(server));
    put("q2", Object.assign({}, good, { notes: good.name }));
    await refuses("a value moved to another field is refused", sealed(server));
    put("q2", Object.assign({}, good, { name: "Planted by the server" }));
    await refuses("an unencrypted value is refused", sealed(server));
    put("q2", Object.assign({}, good, { vault: { at: "2026-11-30" } }));
    await refuses("an unencrypted vault entry is refused", sealed(server));
    put("q2", good);

    const held = JSON.stringify(B.display());
    const outsider = client(server);
    outsider.connect(); await drain();
    doc = outsider.display(); doc.colls.quests.filter((x) => x.id === "q2")[0].name = "Sent without the key"; outsider.update(doc); await drain();
    ok(B.errors.join() === "sealed" && B.status() === "offline" && JSON.stringify(B.display()) === held, "a connected device stops when an unencrypted change arrives");

    const big = makeServer(), U = sealed(big), many = baseState();
    for (let i = 0; i < 450; i++) many.tasks.push({ id: "t" + i, what: "Task " + i, quest: "q1" });
    U.update(S.docFromState(many, true));
    U.connect(); await drain();
    const V = sealed(big);
    V.connect(); await drain();
    ok(U.pendingCount() === 0 && same(U, V) && V.display().colls.tasks[449].what === "Task 449", "a large encrypted upload goes in several pushes and keeps its order");
  }

  console.log(fails ? fails + " failed" : "all passed");
  process.exit(fails ? 1 : 0);
}

main().catch((e) => { console.log("FAIL crashed: " + (e && e.stack || e)); process.exit(1); });
