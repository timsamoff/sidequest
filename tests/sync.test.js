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
  async function drain() {
    for (let round = 0; round < 1000; round++) {
      let guard = 0;
      while (queue.length && guard++ < 100000) queue.shift()();
      await new Promise((r) => setImmediate(r));
      if (!queue.length) return;
    }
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
    let doc = A.display(); doc.colls.quests = [q("big", "x".repeat(140000))]; A.update(doc); await drain();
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
    const q = (id, name) => ({ id: id, name: name, guild: "" });
    const rec = (quests) => ({ quests: quests, tasks: [], decisions: [], workshop: [], jobs: [] });
    const mine = rec([q("a", "Alpha")]), edited = rec([q("a", "Alpha"), q("b", "Beta")]), blank = rec([q("s", "Sample")]);
    const kept = { userId: "u1", mark: S.recordsMark(mine) };
    ok(S.recordsMark(rec([{ guild: "", name: "Alpha", id: "a" }])) === kept.mark, "a copy's mark ignores key order");
    ok(S.recordsMark(edited) !== kept.mark, "a new quest changes the mark");
    let c = S.signInCopy("u1", mine, kept, null, blank, false);
    ok(c.settled && !c.setAside, "the same account's unchanged copy loads without asking");
    c = S.signInCopy("u1", edited, kept, null, blank, false);
    ok(!c.settled && c.device === edited, "the same account's changed copy is offered");
    c = S.signInCopy("u1", mine, { userId: "u1", mark: "" }, null, blank, false);
    ok(!c.settled && c.device === mine, "a copy with unsent changes is offered");
    c = S.signInCopy("u2", mine, kept, null, blank, false);
    ok(c.device === blank && !c.setAside, "another account never receives an unchanged copy");
    c = S.signInCopy("u2", edited, kept, null, blank, false);
    ok(c.device === blank && c.setAside === "u1", "another account's changed copy is set aside for it");
    c = S.signInCopy("u1", blank, { userId: "u2", mark: S.recordsMark(blank) }, edited, blank, false);
    ok(c.device === edited && !c.settled, "a returning account is offered its set-aside copy");
    c = S.signInCopy("u1", rec([q("c", "Gamma")]), null, edited, blank, false);
    ok(c.device.quests.map((x) => x.id).sort().join("") === "abc", "untagged quests join the set-aside copy");
    c = S.signInCopy("u1", blank, null, edited, blank, true);
    ok(c.device === edited, "sample quests are not added to a set-aside copy");
    c = S.signInCopy("u1", edited, null, null, blank, false);
    ok(c.device === edited && !c.settled, "a copy made signed out is treated as before");
  }

  console.log(fails ? fails + " failed" : "all passed");
  process.exit(fails ? 1 : 0);
}

main().catch((e) => { console.log("FAIL crashed: " + (e && e.stack || e)); process.exit(1); });
