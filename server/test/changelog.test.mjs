// Run with: node --test server/test/changelog.test.mjs (from the repo root).
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import * as C from "../src/changelog.js";
import { onMessage, PROTO } from "../src/sync-protocol.js";

const NOW = 1800000000000, DAY = 86400000;
const A = "device-aaaaaaaa", B = "device-bbbbbbbb";
const CTX = { userId: "u1", role: "guildmaster" };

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

const push = (store, device, list) => C.receive(store, device, list.map((c, i) => Object.assign({ n: c.n || i + 1 }, c)), CTX, NOW);
const mk = (id, extra) => Object.assign({ id: id, name: id, notes: "" }, extra);
const create = (id, extra) => ({ type: "create", coll: "quests", id: id, record: mk(id, extra) });
const ids = (store, coll) => (C.snapshot(store).colls[coll] || []).map((r) => r.id);

test("create, set, and remove change the current data and are numbered", () => {
  const s = makeStore();
  const r = push(s, A, [create("q1"), { type: "set", coll: "quests", id: "q1", path: ["name"], value: "Renamed" }]);
  assert.deepEqual(r.results.map((x) => x.ok), [true, true]);
  assert.deepEqual(r.accepted.map((e) => e.seq), [1, 2]);
  assert.equal(C.snapshot(s).colls.quests[0].name, "Renamed");
  push(s, A, [{ n: 3, type: "remove", coll: "quests", id: "q1" }]);
  assert.deepEqual(ids(s, "quests"), []);
  assert.equal(C.headSeq(s), 3);
});

test("nested paths set and unset, and root values work", () => {
  const s = makeStore();
  push(s, A, [create("q1", { hideDone: { tasks: false } })]);
  push(s, A, [
    { n: 2, type: "set", coll: "quests", id: "q1", path: ["hideDone", "tasks"], value: true },
    { n: 3, type: "set", coll: "quests", id: "q1", path: ["extra", "deep"], value: 5 },
    { n: 4, type: "unset", coll: "quests", id: "q1", path: ["notes"] },
    { n: 5, type: "set", path: ["settings", "theme"], value: "dark" }
  ]);
  const snap = C.snapshot(s);
  assert.deepEqual(snap.colls.quests[0].hideDone, { tasks: true });
  assert.equal(snap.colls.quests[0].extra.deep, 5);
  assert.equal("notes" in snap.colls.quests[0], false);
  assert.deepEqual(snap.root, { settings: { theme: "dark" } });
});

test("two devices changing different fields both survive; the same field goes to the later change", () => {
  const s = makeStore();
  push(s, A, [create("q1")]);
  push(s, A, [{ n: 2, type: "set", coll: "quests", id: "q1", path: ["name"], value: "From A" }]);
  push(s, B, [{ n: 1, type: "set", coll: "quests", id: "q1", path: ["notes"], value: "From B" }]);
  push(s, B, [{ n: 2, type: "set", coll: "quests", id: "q1", path: ["name"], value: "From B later" }]);
  const q = C.snapshot(s).colls.quests[0];
  assert.equal(q.notes, "From B");
  assert.equal(q.name, "From B later");
});

test("a retried push is not applied twice", () => {
  const s = makeStore();
  const list = [create("q1"), { type: "set", coll: "quests", id: "q1", path: ["name"], value: "X" }];
  push(s, A, list);
  const again = push(s, A, list);
  assert.deepEqual(again.results.map((x) => x.dup), [true, true]);
  assert.equal(again.accepted.length, 0);
  assert.equal(C.headSeq(s), 2);
  assert.equal(again.ackN, 2);
});

test("a gap in numbers stops the batch; a refused change still uses its number", () => {
  const s = makeStore();
  const gap = push(s, A, [create("q1"), { n: 3, type: "remove", coll: "quests", id: "q1" }]);
  assert.equal(gap.results[1].reason, "gap");
  assert.equal(gap.ackN, 1);
  const refused = push(s, A, [{ n: 2, type: "set", coll: "quests", id: "nope", path: ["name"], value: "X" }, { n: 3, type: "remove", coll: "quests", id: "q1" }]);
  assert.deepEqual(refused.results.map((x) => x.ok), [false, true]);
  assert.equal(refused.results[0].reason, "gone");
  assert.equal(refused.ackN, 3);
});

test("a duplicate create, a missing target, and a bad path are refused", () => {
  const s = makeStore();
  push(s, A, [create("q1")]);
  const r = push(s, A, [
    Object.assign(create("q1"), { n: 2 }),
    { n: 3, type: "remove", coll: "quests", id: "ghost" },
    { n: 4, type: "set", coll: "quests", id: "q1", path: ["name", "inner"], value: 1 }
  ]);
  assert.deepEqual(r.results.map((x) => x.reason), ["exists", "gone", "bad_path"]);
});

test("order: create appends or inserts after, move repositions, and crowding renumbers", () => {
  const s = makeStore();
  push(s, A, [create("a"), create("b"), create("c")]);
  assert.deepEqual(ids(s, "quests"), ["a", "b", "c"]);
  push(s, A, [{ n: 4, type: "move", coll: "quests", id: "c", after: "a" }]);
  assert.deepEqual(ids(s, "quests"), ["a", "c", "b"]);
  push(s, A, [{ n: 5, type: "move", coll: "quests", id: "b", after: null }]);
  assert.deepEqual(ids(s, "quests"), ["b", "a", "c"]);
  push(s, A, [Object.assign(create("d"), { n: 6, after: "b" })]);
  assert.deepEqual(ids(s, "quests"), ["b", "d", "a", "c"]);
  let n = 7;
  for (let i = 0; i < 60; i++) push(s, A, [{ n: n++, type: "move", coll: "quests", id: i % 2 ? "c" : "d", after: "b" }]);
  // Sixty halvings of the gap pass the crowding limit, so the right order here also proves renumbering kept it.
  assert.deepEqual(ids(s, "quests"), ["b", "c", "d", "a"]);
});

test("malformed and dangerous changes are refused", () => {
  const s = makeStore();
  push(s, A, [create("q1")]);
  const bad = [
    { type: "nope", coll: "quests", id: "q1" },
    { type: "set", coll: "quests", id: "q1", path: ["__proto__", "x"], value: 1 },
    { type: "set", coll: "quests", id: "q1", path: [], value: 1 },
    { type: "set", coll: "quests", id: "q1", path: ["name"] },
    { type: "set", coll: "bad name", id: "q1", path: ["name"], value: 1 },
    { type: "create", coll: "quests", id: "x", record: { id: "y" } },
    { type: "remove", path: ["a"] },
    { type: "set", coll: "quests", id: "q1", path: ["name"], value: "x".repeat(C.LIMITS.changeBytes) }
  ].map((c, i) => Object.assign({ n: i + 2 }, c));
  const r = C.receive(s, A, bad, CTX, NOW);
  assert.equal(r.results.every((x) => x.ok === false), true);
  assert.equal(C.snapshot(s).colls.quests.length, 1);
  assert.equal(({}).x, undefined);
  assert.equal(C.receive(s, "x", [], CTX, NOW).error, "bad_device");
  assert.equal(C.receive(s, A, new Array(C.LIMITS.changesPerPush + 1).fill({}), CTX, NOW).error, "too_many");
});

test("the largest brandmark Options accepts can be added and replaced", () => {
  const s = makeStore();
  const data = "data:image/svg+xml;base64," + "A".repeat(Math.ceil(150 * 1024 / 3) * 4);
  const r = C.receive(s, A, [
    { n: 1, type: "create", coll: "files", id: "brandmark", record: { id: "brandmark", data: data } },
    { n: 2, type: "set", coll: "files", id: "brandmark", path: ["data"], value: data }
  ], Object.assign({ personal: true }, CTX), NOW);
  assert.deepEqual(r.results.map((x) => x.ok), [true, true]);
});

test("catch up: changes after a known number, a snapshot for a new or stale device", () => {
  const s = makeStore();
  push(s, A, [create("q1"), create("q2"), create("q3")]);
  assert.equal(C.catchUp(s, null).kind, "snapshot");
  const some = C.catchUp(s, 1);
  assert.equal(some.kind, "changes");
  assert.deepEqual(some.changes.map((e) => e.seq), [2, 3]);
  assert.equal(C.catchUp(s, 3).changes.length, 0);
  assert.equal(C.catchUp(s, 99).kind, "snapshot");
});

test("compaction drops old log entries and sends older devices a snapshot", () => {
  const s = makeStore();
  C.receive(s, A, [Object.assign({ n: 1 }, create("q1"))], CTX, NOW - 40 * DAY);
  C.receive(s, A, [Object.assign({ n: 2 }, create("q2"))], CTX, NOW - 1 * DAY);
  assert.equal(C.compact(s, NOW - 30 * DAY), 1);
  assert.equal(C.catchUp(s, 0).kind, "snapshot");
  assert.equal(C.catchUp(s, 1).kind, "changes");
  assert.deepEqual(ids(s, "quests"), ["q1", "q2"]);
  assert.equal(C.compact(s, NOW - 30 * DAY), 0);
  assert.equal(C.headSeq(s), 2);
});

test("protocol: hello gives a snapshot, push acks the sender and broadcasts, a later hello catches up", () => {
  const s = makeStore();
  let session = { userId: "u1", role: "guildmaster", device: null };
  assert.equal(onMessage(s, session, JSON.stringify({ t: "push", changes: [] }), NOW).replies[0].code, "no_hello");
  const hello = onMessage(s, session, JSON.stringify({ t: "hello", proto: PROTO, device: A, since: null }), NOW);
  assert.equal(hello.replies[0].t, "snapshot");
  assert.equal(hello.replies[0].ackN, 0);
  session = hello.session;
  const pushed = onMessage(s, session, JSON.stringify({ t: "push", changes: [Object.assign({ n: 1 }, create("q1"))] }), NOW);
  assert.equal(pushed.replies[0].t, "ack");
  assert.equal(pushed.replies[0].ackN, 1);
  assert.equal(pushed.broadcast[0].changes[0].seq, 1);
  const later = onMessage(s, { userId: "u2", role: "member", device: null }, JSON.stringify({ t: "hello", proto: PROTO, device: B, since: 0 }), NOW);
  assert.equal(later.replies[0].t, "changes");
  assert.equal(later.replies[0].changes.length, 1);
  const rejoin = onMessage(s, session, JSON.stringify({ t: "hello", proto: PROTO, device: A, since: 1 }), NOW);
  assert.equal(rejoin.replies[0].ackN, 1);
});

test("protocol: wrong version, bad JSON, bad device, and huge messages are handled", () => {
  const s = makeStore(), session = { userId: "u1", role: "member", device: null };
  assert.equal(onMessage(s, session, JSON.stringify({ t: "hello", proto: 99, device: A }), NOW).close.code, 4002);
  assert.equal(onMessage(s, session, "{not json", NOW).replies[0].code, "bad_message");
  assert.equal(onMessage(s, session, JSON.stringify({ t: "hello", proto: PROTO, device: "!" }), NOW).replies[0].code, "bad_device");
  assert.equal(onMessage(s, session, "x".repeat(1048577), NOW).close.code, 1009);
  assert.equal(onMessage(s, session, JSON.stringify({ t: "ping" }), NOW).replies[0].t, "pong");
});

test("guild rules: members can edit and record history but not delete quests, use the Bin, or change settings", () => {
  const s = makeStore();
  const GM = { userId: "gm", role: "guildmaster", personal: false }, MEM = { userId: "m1", role: "member", personal: false };
  const pushAs = (ctx, device, list, start) => C.receive(s, device, list.map((c, i) => Object.assign({ n: (start || 1) + i }, c)), ctx, NOW);
  pushAs(GM, A, [create("q1"), create("c1", { status: "candidate", by: "m1" }), create("c2", { status: "candidate", by: "gm" })]);
  const r = pushAs(MEM, B, [
    { type: "set", coll: "quests", id: "q1", path: ["name"], value: "Edited" },
    { type: "set", path: ["guild", "hist", "2026-11-28"], value: [3, 2] },
    { type: "remove", coll: "quests", id: "q1" },
    { type: "create", coll: "bin", id: "b1", record: { id: "b1" } },
    { type: "set", path: ["guild", "settings", "blockWord"], value: "Week" },
    { type: "remove", coll: "quests", id: "c1" },
    { type: "remove", coll: "quests", id: "c2" }
  ]);
  assert.deepEqual(r.results.map((x) => x.ok ? "ok" : x.reason), ["ok", "ok", "guildmaster_only", "guildmaster_only", "guildmaster_only", "ok", "guildmaster_only"]);
  assert.deepEqual(ids(s, "quests"), ["q1", "c2"]);
  const g = pushAs(GM, A, [{ type: "remove", coll: "quests", id: "q1" }, { type: "set", path: ["guild", "settings", "blockWord"], value: "Week" }], 4);
  assert.ok(g.results.every((x) => x.ok));
});

test("guild rules: personal records are refused outside the personal guild", () => {
  const s = makeStore();
  const GM = { userId: "gm", role: "guildmaster", personal: false }, ME = { userId: "gm", role: "guildmaster", personal: true };
  const shared = C.receive(s, A, [{ n: 1, type: "create", coll: "errands", id: "e1", record: { id: "e1" } }, { n: 2, type: "set", path: ["me", "pins"], value: [] }], GM, NOW);
  assert.deepEqual(shared.results.map((x) => x.reason), ["personal_only", "personal_only"]);
  const s2 = makeStore();
  assert.ok(C.receive(s2, A, [{ n: 1, type: "create", coll: "errands", id: "e1", record: { id: "e1" } }], ME, NOW).results[0].ok);
});

test("guild rules: a member can vault a quest but only the Guildmaster can bring it back", () => {
  const s = makeStore();
  const GM = { userId: "gm", role: "guildmaster", personal: false }, MEM = { userId: "m1", role: "member", personal: false };
  C.receive(s, A, [Object.assign({ n: 1 }, create("q1"))], GM, NOW);
  const r = C.receive(s, B, [
    { n: 1, type: "set", coll: "quests", id: "q1", path: ["vault"], value: { at: "2026-11-28", why: "removed" } },
    { n: 2, type: "set", coll: "quests", id: "q1", path: ["vault"], value: null }
  ], MEM, NOW);
  assert.deepEqual(r.results.map((x) => x.ok ? "ok" : x.reason), ["ok", "guildmaster_only"]);
  assert.ok(C.receive(s, A, [{ n: 2, type: "set", coll: "quests", id: "q1", path: ["vault"], value: null }], GM, NOW).results[0].ok);
});
