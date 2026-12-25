import { Atem } from 'atem-connection';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { verify } from '../mixer/ticket.mjs';
import { authorize } from './policy.mjs';
import { project, execute } from './logic.mjs';

const dataDir = join(process.env.LOCALAPPDATA, 'IAC-ATEM');
const identityPath = join(process.env.LOCALAPPDATA, 'IAC-DLZ', 'data', 'identity.json');
const relayUrl = 'wss://media.imamalicenter.org/api/atem/bridge';
const address = '192.168.1.178';
mkdirSync(dataDir, { recursive: true });
const atem = new Atem({ disableMultithreaded: true, disableExitHandlers: true });
let connected = false, socket, retry, statusTimer, watching = false, generation = '', commandKey = '', lastMessage = 0;
const seen = new Map();
function send(data) { if (socket?.readyState === 1 && socket.bufferedAmount < 250000) socket.send(JSON.stringify(data)); }
function status() { clearTimeout(statusTimer); statusTimer = null; if (watching) send({ type: 'status', ready: connected, state: connected ? project(atem.state) : null }); }
function changed() { if (!statusTimer) statusTimer = setTimeout(status, 30); }
atem.on('error', () => {});
atem.on('connected', () => { connected = true; changed(); });
atem.on('disconnected', () => { connected = false; changed(); });
atem.on('stateChanged', changed);

async function proof(nonce) {
  const identity = JSON.parse(readFileSync(identityPath, 'utf8'));
  const key = await crypto.subtle.importKey('jwk', identity, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const body = JSON.stringify({ scope: 'atem-bridge', nonce, exp: Date.now() + 7000 });
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(body));
  return { body, signature: Buffer.from(signature).toString('base64') };
}
function connectRelay() {
  const ws = socket = new WebSocket(relayUrl); lastMessage = Date.now();
  ws.onmessage = async ({ data }) => {
    if (ws !== socket) return; lastMessage = Date.now();
    try {
      const msg = JSON.parse(data);
      if (msg.type === 'challenge') send({ type: 'auth', ticket: await proof(msg.nonce) });
      else if (msg.type === 'ready') { generation = msg.generation; commandKey = msg.commandKey; watching = msg.watching; status(); }
      else if (msg.type === 'watch') { watching = true; status(); }
      else if (msg.type === 'idle') watching = false;
      else if (msg.type === 'command') {
        let token;
        try {
          token = await verify(msg.command, commandKey, 'atem-command', generation);
          if (!token.id || seen.has(token.id) || token.exp > Date.now() + 3500 || token.actor?.exp < token.exp) throw Error('Invalid command');
          for (const [id, expires] of seen) if (expires < Date.now()) seen.delete(id);
          seen.set(token.id, token.exp); authorize(token.actor, token.request);
          await execute(atem, connected, token.request);
          send({ type: 'result', client: token.actor.client, ok: true, message: 'Switcher acknowledged' });
        } catch (error) { if (token?.actor?.client) send({ type: 'result', client: token.actor.client, ok: false, message: error.message || 'Command failed' }); }
      }
    } catch {}
  };
  ws.onclose = ws.onerror = () => { if (ws !== socket) return; socket = null; generation = ''; commandKey = ''; watching = false; clearTimeout(retry); retry = setTimeout(connectRelay, 2000); };
}
setInterval(() => {
  if (socket && Date.now() - lastMessage > 12000) socket.close();
  if (generation) { send({ type: 'ping' }); status(); }
  writeFileSync(join(dataDir, 'health.json'), JSON.stringify({ at: new Date().toISOString(), connected, relay: !!generation, watching }));
}, 3000);
atem.connect(address).catch(() => {});
connectRelay();
