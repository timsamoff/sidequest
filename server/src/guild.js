import { DurableObject } from "cloudflare:workers";
import { initSchema } from "./changelog.js";
import { onMessage } from "./sync-protocol.js";

// One of these per guild. It holds the guild's data and change log in its own SQLite storage and talks to
// devices over hibernating WebSockets. Only the Worker calls it, after checking sign-in and membership.
export class Guild extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)");
    const sql = ctx.storage.sql;
    this.store = {
      all: (q, ...a) => sql.exec(q, ...a).toArray(),
      run: (q, ...a) => { sql.exec(q, ...a); },
      tx: (fn) => ctx.storage.transactionSync(fn)
    };
    initSchema(this.store);
    // Keepalive pings are answered without waking the object, so an idle connection costs nothing.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/sync") {
      const userId = request.headers.get("x-user-id"), role = request.headers.get("x-role"), personal = request.headers.get("x-personal") === "1";
      if (request.headers.get("upgrade") !== "websocket" || !userId || !role) return new Response("Forbidden", { status: 403 });
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({ userId: userId, role: role, personal: personal, device: null });
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (url.pathname === "/destroy") {
      // The guild was deleted: everyone is disconnected and its data erased.
      this.ctx.getWebSockets().forEach((ws) => ws.close(4001, "guild deleted"));
      await this.ctx.storage.deleteAll();
      return Response.json({ ok: true });
    }
    if (url.pathname === "/kick") {
      // Called when a member is removed or their role changes, so their connections reopen with the new rules.
      const who = url.searchParams.get("user");
      this.ctx.getWebSockets().forEach((ws) => {
        const a = ws.deserializeAttachment();
        if (a && a.userId === who) ws.close(4001, "membership changed");
      });
      return Response.json({ ok: true });
    }
    const sql = this.ctx.storage.sql;
    sql.exec("INSERT INTO meta (k, v) VALUES ('pings', 1) ON CONFLICT(k) DO UPDATE SET v = v + 1");
    const pings = sql.exec("SELECT v FROM meta WHERE k = 'pings'").one().v;
    return Response.json({ ok: true, pings: pings });
  }

  async webSocketMessage(ws, message) {
    const session = ws.deserializeAttachment();
    if (!session) { ws.close(1008, "no session"); return; }
    const out = onMessage(this.store, session, typeof message === "string" ? message : null, Date.now());
    ws.serializeAttachment(out.session);
    out.replies.forEach((r) => ws.send(JSON.stringify(r)));
    if (out.broadcast.length) {
      this.ctx.getWebSockets().forEach((other) => {
        const a = other.deserializeAttachment();
        if (a && a.device) out.broadcast.forEach((b) => other.send(JSON.stringify(b)));
      });
    }
    if (out.close) ws.close(out.close.code, out.close.reason);
  }

  async webSocketClose(ws, code, reason) {
    ws.close(code, reason);
  }
}
