// The messages a device and a guild's Durable Object exchange over the WebSocket. This module has no I/O:
// it takes one incoming message and returns what to send back, what to send to everyone, and the session.
import { catchUp, receive, ackFor, headSeq, validDevice } from "./changelog.js";

export const PROTO = 1;
export const MAX_MESSAGE_BYTES = 1048576;

function error(code, close) {
  return { replies: [{ t: "error", code: code }], broadcast: [], close: close || null };
}

// `session` is { userId, role, device }. Returns { session, replies, broadcast, close }.
export function onMessage(store, session, raw, now) {
  const out = (extra) => Object.assign({ session: session, replies: [], broadcast: [], close: null }, extra);
  if (typeof raw !== "string" || raw.length > MAX_MESSAGE_BYTES) return out(error("too_big", { code: 1009, reason: "message too big" }));
  let msg;
  try { msg = JSON.parse(raw); } catch (e) { return out(error("bad_message")); }
  if (!msg || typeof msg !== "object") return out(error("bad_message"));

  if (msg.t === "ping") return out({ replies: [{ t: "pong" }] });

  if (msg.t === "hello") {
    if (msg.proto !== PROTO) return out(error("proto", { code: 4002, reason: "unsupported protocol" }));
    if (!validDevice(msg.device)) return out(error("bad_device"));
    const next = Object.assign({}, session, { device: msg.device });
    const found = catchUp(store, msg.since);
    const reply = Object.assign({ t: found.kind, ackN: ackFor(store, msg.device) }, found);
    delete reply.kind;
    return { session: next, replies: [reply], broadcast: [], close: null };
  }

  if (msg.t === "push") {
    if (!session.device) return out(error("no_hello"));
    const res = receive(store, session.device, msg.changes, { userId: session.userId, role: session.role, personal: !!session.personal }, now);
    if (res.error) return out(error(res.error));
    const replies = [{ t: "ack", ackN: res.ackN, results: res.results }];
    const broadcast = res.accepted.length ? [{ t: "changes", seq: headSeq(store), changes: res.accepted }] : [];
    return out({ replies: replies, broadcast: broadcast });
  }

  return out(error("bad_message"));
}
