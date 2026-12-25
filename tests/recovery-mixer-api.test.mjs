import test from 'node:test';
import assert from 'node:assert/strict';
import { mixerApi } from '../recovery/mixer-api.mjs';

const userId = '11111111-1111-1111-1111-111111111111';
const targetId = '22222222-2222-2222-2222-222222222222';
const adminId = '33333333-3333-3333-3333-333333333333';
const nonce = '44444444-4444-4444-4444-444444444444';
function harness({ role = 'Administrator', active = true, signedIn = true, rights = ['status'], targetActive = true, refreshCookie = false } = {}) {
  const calls = [];
  const legacy = { fetch: async () => signedIn ? Response.json({ context: { mode: 'supabase', user: { id: userId, fullName: 'Test', role, accessRoles: [role], active } }, data: { profiles: [{ id: targetId, role: 'Videographer', accessRoles: ['Videographer'], active: targetActive }, { id: adminId, role: 'Administrator', active: true }] } }, refreshCookie ? { headers: { 'set-cookie': 'fixture-refreshed=1; Path=/; HttpOnly; Secure' } } : {}) : new Response('', { status: 401 }) };
  const env = { IAC_MIXER: { idFromName: (name) => name, get: () => ({ fetch: async (url, init) => { calls.push({ path: new URL(url).pathname, body: JSON.parse(init.body) }); return Response.json(url.endsWith('/access') ? { rights } : url.endsWith('/issue') ? { fixture: 'ticket' } : { ok: true }); } }) } };
  const run = (body, requestOrigin = 'https://media.imamalicenter.org') => mixerApi(new Request('https://media.imamalicenter.org/api/mixer', { method: 'POST', headers: { origin: requestOrigin, 'content-type': 'application/json', cookie: 'fixture=only' }, body: JSON.stringify(body) }), env, {}, legacy);
  return { run, calls };
}
test('requires the site origin and a valid signed-in session', async () => {
  assert.equal((await harness().run({}, 'https://other.example')).status, 403);
  assert.equal((await harness({ signedIn: false }).run({})).status, 401);
  assert.equal((await harness({ active: false }).run({})).status, 401);
});
test('does not grant access if the mixer denies status permission', async () => {
  const h = harness({ role: 'Videographer', rights: [] });
  assert.equal((await h.run({})).status, 403);
  assert.deepEqual(h.calls.map((x) => x.path), ['/access']);
});
test('issues a ticket only for a valid nonce and the authenticated user', async () => {
  const h = harness();
  assert.equal((await h.run({ nonce: 'invalid' })).status, 400);
  assert.equal((await h.run({ nonce })).status, 200);
  assert.equal(h.calls[0].path, '/issue');
  assert.equal(h.calls[0].body.uid, userId);
  assert.equal(h.calls[0].body.nonce, nonce);
});
test('only administrators can modify grants', async () => {
  const h = harness({ role: 'Videographer' });
  assert.equal((await h.run({ action: 'grant', target: targetId, grant: {} })).status, 403);
  assert.equal(h.calls.length, 0);
});
test('blocks changes to administrators, oneself, and inactive accounts', async () => {
  const h = harness();
  assert.equal((await h.run({ action: 'grant', target: userId, grant: {} })).status, 403);
  assert.equal((await h.run({ action: 'grant', target: adminId, grant: {} })).status, 403);
  assert.equal((await harness({ targetActive: false }).run({ action: 'grant', target: targetId, grant: {} })).status, 403);
  assert.equal(h.calls.length, 0);
});
test('passes an authorized grant through to the mixer permission store', async () => {
  const h = harness();
  const grant = { rights: ['status', 'fader'], channels: ['i.0'] };
  assert.equal((await h.run({ action: 'grant', target: targetId, grant })).status, 200);
  assert.equal(h.calls[0].path, '/manage');
  assert.deepEqual(h.calls[0].body.grant, grant);
});
test('passes refreshed session cookies back to the browser', async () => {
  const response = await harness({ refreshCookie: true }).run({});
  assert.match(response.headers.get('set-cookie'), /fixture-refreshed=1/);
});
