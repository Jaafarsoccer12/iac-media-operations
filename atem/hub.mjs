import { sign, verify } from '../mixer/ticket.mjs';
import publicKey from '../mixer/monitor-public.json' with { type: 'json' };
import { access, authorize, validateGrant } from './policy.mjs';

const send = (ws, data) => { if (ws?.readyState === 1) ws.send(JSON.stringify(data)); };
async function authenticateBridge(ticket, nonce) {
  const key = await crypto.subtle.importKey('jwk', publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  if (!ticket || !(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Uint8Array.from(atob(ticket.signature), c => c.charCodeAt(0)), new TextEncoder().encode(ticket.body)))) throw Error('Unknown bridge');
  const data = JSON.parse(ticket.body);
  if (data.scope !== 'atem-bridge' || data.nonce !== nonce || !Number.isSafeInteger(data.exp) || data.exp <= Date.now() || data.exp > Date.now() + 12000) throw Error('Invalid bridge');
}
export class AtemHub {
  viewers = new Map();
  bridge = null;
  videoPublisher = null;
  constructor(ctx) { this.storage = ctx.storage; }
  async getAccess(user) { return access(user.roles, await this.storage.get('grant:' + user.uid)); }
  async fetch(request) {
    this.sessionKey ??= crypto.randomUUID() + crypto.randomUUID();
    const path = new URL(request.url).pathname;
    if (request.method === 'POST' && path === '/atem/access') {
      const user = await request.json(); return Response.json({ rights: await this.getAccess(user) });
    }
    if (request.method === 'POST' && path === '/atem/manage') {
      const { uid, roles, target, grant } = await request.json();
      if (!roles?.includes('Administrator')) return new Response('Denied', { status: 403 });
      if (target !== undefined) {
        if (typeof target !== 'string' || !/^[0-9a-f-]{36}$/.test(target) || target === uid) return new Response('Invalid target', { status: 400 });
        let value; try { value = grant === null ? null : validateGrant(grant); } catch { return new Response('Invalid permissions', { status: 400 }); }
        if (value?.length) await this.storage.put('grant:' + target, value); else await this.storage.delete('grant:' + target);
        for (const [ws, user] of this.viewers) if (user.uid === target) ws.close(4001, 'Permissions updated');
      }
      const grants = await this.storage.list({ prefix: 'grant:' });
      return Response.json({ grants: Object.fromEntries([...grants].map(([key, value]) => [key.slice(6), value])) });
    }
    if (request.method === 'POST' && path === '/atem/issue') {
      const { nonce, uid, name, roles } = await request.json();
      return Response.json(await sign({ scope: 'atem-operator', nonce, uid, name, roles, exp: Date.now() + 60000 }, this.sessionKey));
    }
    if (!['/api/atem/monitor', '/api/atem/bridge'].includes(path) || this.viewers.size >= 64) return new Response('Unavailable', { status: 503 });
    const [client, ws] = Object.values(new WebSocketPair()), device = path.endsWith('/bridge');
    ws.accept();
    let nonce = crypto.randomUUID(), waiting = false, expiry, count = 0, start = Date.now();
    const expire = ms => { clearTimeout(expiry); expiry = setTimeout(() => ws.close(4001, 'Session expired'), ms); };
    const cleanup = () => {
      clearTimeout(expiry); const viewer = this.viewers.get(ws); this.viewers.delete(ws);
      if (viewer?.videoId) send(this.videoPublisher, { type: 'videoStop', client: viewer.client, id: viewer.videoId });
      if (ws === this.videoPublisher) { this.videoPublisher = null; for (const [other,user] of this.viewers) if (user.videoId) { send(other,{type:'videoError',id:user.videoId,message:'Video sharing stopped on the Mini PC.'}); user.videoId=null; } }
      if (ws === this.bridge) { this.bridge = null; for (const viewer of this.viewers.keys()) send(viewer, { type: 'offline' }); }
      if (!this.viewers.size) send(this.bridge, { type: 'idle' });
    };
    ws.addEventListener('close', cleanup); ws.addEventListener('error', cleanup);
    ws.addEventListener('message', async ({ data }) => {
      try {
        if (typeof data !== 'string' || data.length > (device ? 250000 : 60000)) throw Error('Invalid message');
        if (Date.now() - start > 1000) { start = Date.now(); count = 0; }
        if (++count > (device ? 120 : 30)) throw Error('Too many messages');
        const msg = JSON.parse(data);
        if (msg.type === 'auth') {
          if (waiting || (device && this.bridge === ws)) throw Error('Invalid authentication');
          waiting = true;
          const user = device ? await authenticateBridge(msg.ticket, nonce) : await verify(msg.ticket, this.sessionKey, 'atem-operator', nonce);
          if (ws.readyState !== 1) return;
          nonce = crypto.randomUUID();
          if (device) {
            if (this.bridge && this.bridge !== ws) this.bridge.close(4002, 'Replaced');
            this.bridge = ws; this.generation = crypto.randomUUID(); this.commandKey = crypto.randomUUID() + crypto.randomUUID();
            send(ws, { type: 'ready', generation: this.generation, commandKey: this.commandKey, watching: !!this.viewers.size }); expire(12000);
          } else {
            const rights = await this.getAccess(user);
            if (!rights.includes('view')) throw Error('No access');
            const prev = this.viewers.get(ws);
            if (prev && prev.uid !== user.uid) throw Error('Changed account');
            if (ws === this.videoPublisher && !user.roles?.includes('Administrator')) throw Error('Administrator required');
            this.viewers.set(ws, { ...user, rights, client: prev?.client ?? crypto.randomUUID(), videoId: prev?.videoId ?? null });
            expire(Math.max(1, user.exp - Date.now())); send(ws, { type: 'ready', nonce, rights });
            if (this.bridge) send(this.bridge, { type: 'watch' }); else send(ws, { type: 'offline' });
          }
          waiting = false; return;
        }
        if (device) {
          if (ws !== this.bridge) throw Error('Unknown bridge'); expire(12000);
          if (msg.type === 'ping') return send(ws, { type: 'pong' });
          for (const [viewer, user] of this.viewers) {
            if (user.exp > Date.now() && (msg.type === 'status' || msg.type === 'offline' || (msg.type === 'result' && msg.client === user.client))) send(viewer, msg);
          }
          return;
        }
        const actor = this.viewers.get(ws), now = Date.now();
        if (!actor || actor.exp <= now || !this.bridge) throw Error('Unavailable');
        if (msg.type === 'videoPublish') {
          if (!actor.roles?.includes('Administrator')) throw Error('Administrator required');
          if (this.videoPublisher && this.videoPublisher !== ws) { send(ws,{type:'videoPublishError',message:'Video is already being shared from another device.'}); return; }
          this.videoPublisher=ws; send(ws,{type:'videoPublishing'}); return;
        }
        if (msg.type === 'videoAnswer' || msg.type === 'videoError') {
          if (ws !== this.videoPublisher || typeof msg.client !== 'string' || typeof msg.id !== 'string' || (msg.type==='videoAnswer' && (typeof msg.sdp !== 'string' || msg.sdp.length > 50000))) throw Error('Invalid video response');
          for (const [target,user] of this.viewers) if (user.client===msg.client && user.videoId===msg.id && user.exp>now) send(target, msg.type==='videoAnswer'?{type:msg.type,id:msg.id,sdp:msg.sdp}:{type:msg.type,id:msg.id,message:'The Mini PC could not share its video.'});
          return;
        }
        if (msg.type === 'videoOffer') {
          if (typeof msg.id !== 'string' || !/^[0-9a-f-]{36}$/.test(msg.id) || typeof msg.sdp !== 'string' || msg.sdp.length < 20 || msg.sdp.length > 50000) throw Error('Invalid video request');
          if (!this.videoPublisher || this.videoPublisher === ws) { send(ws,{type:'videoError',id:msg.id,message:'Start sharing the ATEM video on the Mini PC first.'}); return; }
          if (actor.videoId) send(this.videoPublisher, { type: 'videoStop', client: actor.client, id: actor.videoId });
          actor.videoId = msg.id; send(this.videoPublisher, { type: 'videoOffer', client: actor.client, id: msg.id, sdp: msg.sdp }); return;
        }
        if (msg.type === 'videoStop') { if (actor.videoId) send(this.videoPublisher, { type: 'videoStop', client: actor.client, id: actor.videoId }); actor.videoId = null; return; }
        if (msg.type !== 'request') throw Error('Unavailable');
        authorize(actor, msg.request);
        if (!Number.isSafeInteger(msg.request.sent) || Math.abs(now - msg.request.sent) > 2500) throw Error('Stale request');
        const command = await sign({ scope: 'atem-command', nonce: this.generation, id: crypto.randomUUID(), actor, exp: Math.min(actor.exp, now + 3000), request: msg.request }, this.commandKey);
        send(this.bridge, { type: 'command', command });
      } catch { ws.close(4003, 'Invalid or unauthorized request'); }
    });
    expire(7000); send(ws, { type: 'challenge', nonce });
    return new Response(null, { status: 101, webSocket: client });
  }
}
