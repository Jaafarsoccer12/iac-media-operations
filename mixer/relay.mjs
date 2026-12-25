import { authorize, effective, allowedKey, validateGrant } from "./policy.mjs";
import { sign, verify } from "./ticket.mjs";
import publicKey from "./monitor-public.json" with { type: "json" };
import { AtemHub } from "../atem/hub.mjs";

async function authenticateDevice(ticket, nonce) {
  const key = await crypto.subtle.importKey("jwk", publicKey, { name: "ECDSA", namedCurve: "P-256" }, false, [
    "verify",
  ]);
  const valid = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    Uint8Array.from(atob(ticket.signature), (c) => c.charCodeAt(0)),
    new TextEncoder().encode(ticket.body),
  );
  if (!valid) throw Error("Unrecognized device");
  const message = JSON.parse(ticket.body);
  if (
    message.scope !== "bridge" ||
    message.nonce !== nonce ||
    !Number.isSafeInteger(message.exp) ||
    message.exp <= Date.now() ||
    message.exp > Date.now() + 12000
  )
    throw Error("Invalid challenge");
  return message;
}

const worker = {
  fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    if (
      request.headers.get("Upgrade")?.toLowerCase() !== "websocket" ||
      request.method !== "GET" ||
      (url.pathname === "/api/mixer/monitor"
        ? origin !== url.origin
        : url.pathname !== "/api/mixer/bridge" || origin)
    ) {
      return new Response("Forbidden", { status: 403 });
    }
    return env.IAC_MIXER.get(env.IAC_MIXER.idFromName("iac-dlz")).fetch(request);
  },
};
export default worker;
function send(ws, data) {
  if (ws?.readyState === 1) ws.send(JSON.stringify(data));
}
export class MixerHub {
  constructor(ctx) {
    this.storage = ctx.storage;
    this.atem = new AtemHub(ctx);
  }
  async access(user) {
    user.grant = await this.storage.get("grant:" + user.uid);
    return effective(user);
  }
  async manage(input) {
    const { roles, uid, target, grant } = input;
    if (!roles.includes("Administrator")) return new Response("Denied", { status: 403 });
    if (target !== undefined) {
      if (typeof target !== "string" || !/^[0-9a-f-]{36}$/.test(target) || target === uid)
        return new Response("Invalid target", { status: 400 });
      let next;
      try {
        next = grant === null ? null : validateGrant(grant);
      } catch {
        return new Response("Invalid permissions", { status: 400 });
      }
      const key = "grant:" + target;
      await this.storage.transaction(async (tx) => {
        const before = await tx.get(key);
        if (next) await tx.put(key, next);
        else await tx.delete(key);
        await tx.put("access:" + Date.now() + ":" + crypto.randomUUID(), {
          uid,
          target,
          before: before ?? null,
          after: next,
          at: Date.now(),
        });
      });
      for (const [socket, user] of this.viewers)
        if (user.uid === target) {
          this.viewers.delete(socket);
          socket.close(4001, "Permissions updated");
        }
    }
    const grants = await this.storage.list({ prefix: "grant:" });
    return Response.json({ grants: Object.fromEntries([...grants].map(([key, g]) => [key.slice(6), g])) });
  }
  viewers = new Map();
  bridge = null;
  async fetch(request) {
    const requestPath = new URL(request.url).pathname;
    if (requestPath.startsWith("/atem/") || requestPath.startsWith("/api/atem/")) return this.atem.fetch(request);
    this.sessionKey ??= crypto.randomUUID() + crypto.randomUUID();
    const path = new URL(request.url).pathname;
    if (request.method === "POST" && path === "/manage") return this.manage(await request.json());
    if (request.method === "POST" && path === "/access")
      return Response.json(await this.access(await request.json()));
    if (path === "/issue" && request.method === "POST") {
      const { nonce, uid, name, roles } = await request.json();
      return Response.json(
        await sign({ scope: "operator", nonce, uid, name, roles, exp: Date.now() + 60000 }, this.sessionKey),
      );
    }
    if (this.viewers.size >= 64) return new Response("Busy", { status: 429 });
    const [client, ws] = Object.values(new WebSocketPair());
    const device = path === "/api/mixer/bridge";
    ws.accept();
    let nonce = crypto.randomUUID(),
      waiting = false,
      burst = 0,
      windowStart = Date.now(),
      expiry;
    const expire = (ms) => {
      clearTimeout(expiry);
      expiry = setTimeout(() => ws.close(4001, "Session expired"), ms);
    };
    const cleanup = () => {
      clearTimeout(expiry);
      this.viewers.delete(ws);
      if (ws === this.bridge) {
        this.bridge = null;
        this.broadcast({ type: "offline" });
      }
      if (!this.viewers.size) send(this.bridge, { type: "idle" });
    };
    ws.addEventListener("close", cleanup);
    ws.addEventListener("error", cleanup);
    ws.addEventListener("message", async ({ data }) => {
      try {
        if (typeof data !== "string" || data.length > (device ? 250000 : 12000)) throw Error();
        if (Date.now() - windowStart > 1000) {
          windowStart = Date.now();
          burst = 0;
        }
        if (++burst > (device ? 100 : 12)) throw Error();
        const msg = JSON.parse(data);
        if (msg.type === "auth") {
          if (waiting || (device && this.bridge === ws)) throw Error();
          waiting = true;
          const user = device
            ? await authenticateDevice(msg.ticket, nonce)
            : await verify(msg.ticket, this.sessionKey, "operator", nonce);
          if (ws.readyState !== 1) return;
          nonce = crypto.randomUUID();
          if (device) {
            if (this.bridge && this.bridge !== ws) this.bridge.close(4002, "Replaced");
            this.bridge = ws;
            this.generation = crypto.randomUUID();
            this.commandKey = crypto.randomUUID() + crypto.randomUUID();
            send(ws, {
              type: "ready",
              generation: this.generation,
              commandKey: this.commandKey,
              watching: !!this.viewers.size,
            });
            expire(12000);
          } else {
            const { rights, channels } = await this.access(user);
            if (ws.readyState !== 1) return;
            if (!rights.includes("status") || !user.uid) throw Error();
            const prev = this.viewers.get(ws);
            if (prev && prev.uid !== user.uid) throw Error();
            this.viewers.set(ws, { ...user, rights, channels, client: prev?.client ?? crypto.randomUUID() });
            expire(Math.max(1, user.exp - Date.now()));
            send(ws, { type: "ready", nonce, rights });
            if (this.bridge) send(this.bridge, { type: "watch" });
            else send(ws, { type: "offline" });
          }
          waiting = false;
          return;
        }
        if (device) {
          if (ws !== this.bridge) throw Error();
          expire(12000);
          if (msg.type === "ping") return send(ws, { type: "pong" });
          this.broadcast(msg);
          return;
        }
        const actor = this.viewers.get(ws);
        if (!actor || actor.exp <= Date.now() || msg.type !== "request") throw Error();
        if (!this.bridge) return send(ws, { type: "offline" });
        const now = Date.now();
        authorize(actor, msg.request);
        if (
          !Number.isSafeInteger(msg.request.sent) ||
          now - msg.request.sent > 2500 ||
          now - msg.request.sent < -2500
        )
          throw Error();
        const bridge = this.bridge;
        const command = await sign(
          {
            scope: "command",
            nonce: this.generation,
            id: crypto.randomUUID(),
            actor,
            exp: Math.min(actor.exp, now + 3000, msg.request.sent + 3000),
            request: msg.request,
          },
          this.commandKey,
        );
        if (this.bridge === bridge && this.viewers.get(ws) === actor)
          send(bridge, { type: "command", command });
      } catch {
        ws.close(4003, "Invalid or unauthorized request");
      }
    });
    expire(7000);
    send(ws, { type: "challenge", nonce });
    return new Response(null, { status: 101, webSocket: client });
  }
  broadcast(msg) {
    for (const [ws, user] of this.viewers) {
      if (user.exp <= Date.now()) continue;
      if (msg.type === "vu" && user.rights.includes("meters")) send(ws, msg);
      if (msg.type === "offline") send(ws, msg);
      if (msg.type === "result" && msg.client === user.client) send(ws, msg);
      if (msg.type === "status") {
        const { config, history, presets, lock, supervisedKeys, ...state } = msg;
        send(ws, {
          ...state,
          writable: state.writable.filter((k) => allowedKey(user, k)),
          lock: lock && {
            name: lock.name,
            mine: lock.client === user.client,
            supervised: lock.supervised,
            remaining: Math.max(0, Math.ceil((lock.until - Date.now()) / 1000)),
          },
          supervisedKeys: user.rights.includes("override") ? supervisedKeys : undefined,
          config: user.rights.includes("configure") ? config : undefined,
          history: user.rights.includes("history") ? history : undefined,
          presets: user.rights.some((r) => ["presets", "recall"].includes(r)) ? presets : undefined,
        });
      }
    }
  }
}
