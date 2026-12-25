export const rights = ['view', 'switch', 'transition', 'keys', 'media', 'audio', 'record', 'stream', 'macros'];
const actionRights = {
  preview: 'switch', program: 'switch', cut: 'switch', auto: 'switch',
  transitionStyle: 'transition', transitionRate: 'transition', transitionPosition: 'transition', fadeBlack: 'transition',
  upstreamOnAir: 'keys', downstreamOnAir: 'keys', downstreamTie: 'keys', downstreamAuto: 'keys',
  upstreamFill: 'keys', upstreamCut: 'keys', downstreamFill: 'keys', downstreamCut: 'keys', superBox: 'keys',
  auxSource: 'media', mediaSource: 'media', mediaPlayback: 'media',
  audioMix: 'audio', audioFader: 'audio', audioMaster: 'audio',
  startRecord: 'record', stopRecord: 'record', startStream: 'stream', stopStream: 'stream',
  macroRun: 'macros', macroStop: 'macros',
};
export function validateGrant(value) {
  if (!Array.isArray(value) || value.some(x => !rights.includes(x)) || new Set(value).size !== value.length || (value.length && !value.includes('view'))) throw Error('Invalid access settings');
  return value;
}
export function access(roles, grant) {
  return roles?.includes('Administrator') ? rights : (grant ? validateGrant(grant) : []);
}
export function authorize(actor, request) {
  const required = actionRights[request?.action];
  if (!actor?.uid || !Array.isArray(actor.rights) || !actor.rights.includes('view') || !required || !actor.rights.includes(required)) throw Error('Permission denied');
  const integer = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  const bool = v => typeof v === 'boolean';
  const source = v => integer(v, 0, 65535);
  const keyer = v => integer(v, 0, 3);
  const down = v => integer(v, 0, 1);
  const input = v => integer(v, 0, 65535);
  switch (request.action) {
    case 'preview': case 'program': if (!source(request.source)) throw Error('Invalid source'); break;
    case 'transitionStyle': if (!integer(request.value, 0, 4)) throw Error('Invalid transition'); break;
    case 'transitionRate': if (!integer(request.value, 1, 250)) throw Error('Invalid rate'); break;
    case 'transitionPosition': if (!integer(request.value, 0, 10000)) throw Error('Invalid position'); break;
    case 'upstreamOnAir': if (!keyer(request.index) || !bool(request.value)) throw Error('Invalid keyer'); break;
    case 'downstreamOnAir': case 'downstreamTie': if (!down(request.index) || !bool(request.value)) throw Error('Invalid keyer'); break;
    case 'downstreamAuto': if (!down(request.index)) throw Error('Invalid keyer'); break;
    case 'upstreamFill': case 'upstreamCut': if (!keyer(request.index) || !source(request.source)) throw Error('Invalid keyer source'); break;
    case 'downstreamFill': case 'downstreamCut': if (!down(request.index) || !source(request.source)) throw Error('Invalid keyer source'); break;
    case 'superBox': if (!integer(request.index, 0, 3) || !bool(request.value)) throw Error('Invalid box'); break;
    case 'auxSource': if (!integer(request.index, 0, 2) || !source(request.source)) throw Error('Invalid output source'); break;
    case 'mediaSource': if (!integer(request.index, 0, 1) || !integer(request.still, 0, 31)) throw Error('Invalid media'); break;
    case 'mediaPlayback': if (!integer(request.index, 0, 1) || !bool(request.value)) throw Error('Invalid media'); break;
    case 'audioMix': if (!input(request.input) || typeof request.source !== 'string' || !/^-?\d{1,20}$/.test(request.source) || ![1,2,4].includes(request.value)) throw Error('Invalid audio'); break;
    case 'audioFader': if (!input(request.input) || typeof request.source !== 'string' || !/^-?\d{1,20}$/.test(request.source) || !integer(request.value, -10000, 1000)) throw Error('Invalid audio'); break;
    case 'audioMaster': if (!integer(request.value, -10000, 1000)) throw Error('Invalid audio'); break;
    case 'macroRun': if (!integer(request.index, 0, 99)) throw Error('Invalid macro'); break;
  }
}
