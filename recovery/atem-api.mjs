const origin = 'https://media.imamalicenter.org';
export async function atemApi(request, env, ctx, legacy) {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (request.headers.get('origin') !== origin || request.headers.get('content-type') !== 'application/json') return Response.json({ error: 'Site origin required' }, { status: 403 });
  let result, cookies = [];
  try {
    const response = await legacy.fetch(new Request(origin + '/api/bootstrap', { headers: { cookie: request.headers.get('cookie') || '', accept: 'application/json' } }), env, ctx);
    if (!response.ok) return Response.json({ error: 'Sign in with an active account' }, { status: 401 });
    cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [response.headers.get('set-cookie')].filter(Boolean);
    result = await response.json();
  } catch { return Response.json({ error: 'Session unavailable' }, { status: 503 }); }
  const reply = response => { if (!cookies.length) return response; const copy = new Response(response.body, response); for (const cookie of cookies) copy.headers.append('set-cookie', cookie); return copy; };
  const user = result?.context?.user;
  if (result?.context?.mode !== 'supabase' || !user?.id || user.active === false) return reply(Response.json({ error: 'Sign in with an active account' }, { status: 401 }));
  const roles = user.id === env.MIXER_CMO_USER_ID ? ['Administrator'] : (user.accessRoles ?? [user.role]);
  if (!Array.isArray(roles) || !env.IAC_MIXER) return reply(Response.json({ error: 'ATEM unavailable' }, { status: 503 }));
  let input; try { input = await request.json(); } catch { input = null; }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return reply(Response.json({ error: 'JSON object required' }, { status: 400 }));
  const hub = env.IAC_MIXER.get(env.IAC_MIXER.idFromName('iac-atem'));
  const send = (path, body) => hub.fetch('https://atem.internal/atem/' + path, { method: 'POST', body: JSON.stringify({ uid: user.id, roles, ...body }) });
  if (input.action === 'access' || input.action === 'grant') {
    if (!roles.includes('Administrator')) return reply(Response.json({ error: 'Administrator access required' }, { status: 403 }));
    if (input.action === 'access') return reply(await send('manage', {}));
    const target = input.target, profile = Array.isArray(result.data?.profiles) ? result.data.profiles.find(p => p.id === target) : null;
    if (typeof target !== 'string' || !/^[0-9a-f-]{36}$/.test(target) || target === user.id || target === env.MIXER_CMO_USER_ID || !profile?.active || profile.role === 'Administrator' || profile.accessRoles?.includes('Administrator')) return reply(Response.json({ error: 'Account protected' }, { status: 403 }));
    return reply(await send('manage', { target, grant: input.grant }));
  }
  if (input.nonce === undefined) {
    const a = await send('access', {}), body = await a.json();
    if (!a.ok || !body.rights?.includes('view')) return reply(Response.json({ error: 'ATEM access denied' }, { status: 403 }));
    return reply(Response.json({ url: 'wss://media.imamalicenter.org/api/atem/monitor', rights: body.rights }));
  }
  if (typeof input.nonce !== 'string' || !/^[0-9a-f-]{36}$/.test(input.nonce)) return reply(Response.json({ error: 'Invalid challenge' }, { status: 400 }));
  const issued = await send('issue', { nonce: input.nonce, name: user.fullName });
  if (!issued.ok) return reply(Response.json({ error: 'ATEM unavailable' }, { status: 503 }));
  return reply(Response.json({ ticket: await issued.json() }));
}
