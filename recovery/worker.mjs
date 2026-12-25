import legacy from '../.recovery/legacy-worker.mjs';
import relay from '../mixer/relay.mjs';
import { mixerApi } from './mixer-api.mjs';
import { atemApi } from './atem-api.mjs';
export { MixerHub } from '../mixer/relay.mjs';
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from '../.recovery/legacy-worker.mjs';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/atem/monitor' || url.pathname === '/api/atem/bridge') {
      const bridge = url.pathname.endsWith('/bridge'), origin = request.headers.get('origin');
      if (url.origin !== 'https://media.imamalicenter.org' || request.method !== 'GET' || request.headers.get('upgrade')?.toLowerCase() !== 'websocket' || (bridge ? !!origin : origin !== url.origin)) return new Response('Forbidden', { status: 403 });
      return env.IAC_MIXER.get(env.IAC_MIXER.idFromName('iac-atem')).fetch(request);
    }
    if (url.pathname === '/api/atem') return atemApi(request, env, ctx, legacy);
    if (url.pathname === '/api/mixer/monitor' || url.pathname === '/api/mixer/bridge') {
      if (url.origin !== 'https://media.imamalicenter.org') return new Response('Forbidden', { status: 403 });
      return relay.fetch(request, env);
    }
    if (url.pathname === '/api/mixer') return mixerApi(request, env, ctx, legacy);
    if (url.pathname === '/iac-mixer' || url.pathname === '/iac-mixer/') {
      const assetUrl = new URL('/iac-mixer/shell.txt', url);
      const asset = await env.ASSETS.fetch(new Request(assetUrl, request));
      return new Response(asset.body, { status: asset.status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
    }
    if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/iac-mixer/') || url.pathname.startsWith('/iac-atem/') || url.pathname.startsWith('/icons/') || url.pathname === '/iac-media-logo-light.png' || url.pathname === '/iac-media-logo-dark.png' || url.pathname === '/sw.js' || url.pathname === '/pdf.worker.min.mjs' || url.pathname === '/manifest.webmanifest') {
      return env.ASSETS.fetch(request);
    }
    const response = await legacy.fetch(request, env, ctx);
    if (url.pathname === '/' && request.method === 'GET' && response.headers.get('content-type')?.includes('text/html')) {
      return new HTMLRewriter().on('head', {
        element(head) { head.append('<script src="/iac-mixer/launcher.js" defer></script><script src="/iac-atem/launcher.js" defer></script>', { html: true }); },
      }).transform(response);
    }
    return response;
  },
  scheduled: legacy.scheduled,
};
