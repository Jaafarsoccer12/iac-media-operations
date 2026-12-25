const origin = 'https://media.imamalicenter.org';
const deny = () => Response.json({ error: 'Administrator access required or account protected' }, { status: 403 });

// Authenticate using the recovered application's existing session handling.
export async function mixerApi(request, env, ctx, legacyApp) {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (request.headers.get('origin') !== origin || request.headers.get('content-type') !== 'application/json') {
    return Response.json({ error: 'Site origin required' }, { status: 403 });
  }
  const bootstrapRequest = new Request(new URL('/api/bootstrap', origin), {
    headers: { cookie: request.headers.get('cookie') || '', accept: 'application/json' },
  });
  let bootstrap;
  let refreshedCookies = [];
  try {
    const response = await legacyApp.fetch(bootstrapRequest, env, ctx);
    if (!response.ok) return Response.json({ error: 'Sign in with an active IAC account' }, { status: 401 });
    refreshedCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [response.headers.get('set-cookie')].filter(Boolean);
    bootstrap = await response.json();
  } catch {
    return Response.json({ error: 'Session unavailable' }, { status: 503 });
  }
  const respond = (response) => {
    if (!refreshedCookies.length) return response;
    const result = new Response(response.body, response);
    for (const cookie of refreshedCookies) result.headers.append('set-cookie', cookie);
    return result;
  };
  const { context, data } = bootstrap || {};
  const user = context?.user;
  if (context?.mode !== 'supabase' || !user || typeof user.id !== 'string' || user.active === false) {
    return respond(Response.json({ error: 'Sign in with an active IAC account' }, { status: 401 }));
  }
  const roles = user.id === env.MIXER_CMO_USER_ID ? ['Administrator'] : (user.accessRoles ?? [user.role]);
  if (!Array.isArray(roles)) return respond(Response.json({ error: 'Invalid account roles' }, { status: 403 }));
  let input;
  try { input = await request.json(); } catch { input = null; }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return respond(Response.json({ error: 'JSON object required' }, { status: 400 }));
  }
  if (!env.IAC_MIXER) return respond(Response.json({ error: 'Mixer unavailable' }, { status: 503 }));
  const hub = env.IAC_MIXER.get(env.IAC_MIXER.idFromName('iac-dlz'));
  const send = (path, body) => hub.fetch('https://mixer.internal/' + path, {
    method: 'POST', body: JSON.stringify({ uid: user.id, roles, ...body }),
  });
  if (input.action === 'access' || input.action === 'grant') {
    if (!roles.includes('Administrator')) return respond(deny());
    if (input.action === 'access') return respond(await send('manage', {}));
    const target = input.target;
    if (typeof target !== 'string' || !/^[0-9a-f-]{36}$/.test(target) || target === user.id || target === env.MIXER_CMO_USER_ID) return respond(deny());
    const profile = Array.isArray(data?.profiles) ? data.profiles.find((p) => p.id === target) : null;
    if (!profile?.active || profile.role === 'Administrator' || profile.accessRoles?.includes('Administrator')) return respond(deny());
    return respond(await send('manage', { target, grant: input.grant }));
  }
  if (input.nonce === undefined) {
    const result = await send('access', {});
    if (!result.ok) return respond(Response.json({ error: 'Mixer unavailable' }, { status: 503 }));
    const access = await result.json();
    if (!Array.isArray(access.rights) || !access.rights.includes('status')) return respond(Response.json({ error: 'Mixer access denied' }, { status: 403 }));
    return respond(Response.json({ url: 'wss://media.imamalicenter.org/api/mixer/monitor', rights: access.rights }));
  }
  if (typeof input.nonce !== 'string' || !/^[0-9a-f-]{36}$/.test(input.nonce)) return respond(Response.json({ error: 'Invalid challenge' }, { status: 400 }));
  const result = await send('issue', { nonce: input.nonce, name: user.fullName });
  if (!result.ok) return respond(Response.json({ error: 'Mixer unavailable' }, { status: 503 }));
  return respond(Response.json({ ticket: await result.json() }));
}
