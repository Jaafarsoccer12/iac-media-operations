export function project(s) {
  const me = s?.video?.mixEffects?.[0];
  const inputs = Object.values(s?.inputs || {}).filter(Boolean).map(x => ({ id: x.inputId, name: x.longName, short: x.shortName, me: x.meAvailability }));
  const audio = [];
  for (const [input, channel] of Object.entries(s?.fairlight?.inputs || {}))
    for (const [source, value] of Object.entries(channel?.sources || {})) {
      const p = value?.properties;
      if (p) audio.push({ input: Number(input), source, fader: p.faderGain, mix: p.mixOption, supported: p.supportedMixOptions });
    }
  return {
    model: 'ATEM Mini Extreme', inputs,
    program: me?.programInput, preview: me?.previewInput,
    transition: me && { style: me.transitionProperties?.nextStyle, position: me.transitionPosition?.handlePosition, running: me.transitionPosition?.inTransition, mixRate: me.transitionSettings?.mix?.rate },
    fadeBlack: me?.fadeToBlack,
    upstream: (me?.upstreamKeyers || []).map(k => k && ({ onAir: k.onAir, type: k.mixEffectKeyType, fill: k.fillSource, cut: k.cutSource })),
    downstream: (s?.video?.downstreamKeyers || []).map(k => k && ({ onAir: k.onAir, tie: k.properties?.tie, fill: k.sources?.fillSource, cut: k.sources?.cutSource })),
    boxes: (s?.video?.superSources?.[0]?.boxes || []).map(b => b && ({ enabled: b.enabled, source: b.source, x: b.x, y: b.y, size: b.size })),
    aux: s?.video?.auxilliaries || [],
    media: (s?.media?.players || []).map(p => p && ({ sourceType: p.sourceType, still: p.stillIndex, playing: p.playing, loop: p.loop })),
    stills: (s?.media?.stillPool || []).map((p, index) => p?.isUsed ? ({ index, name: p.fileName }) : null).filter(Boolean),
    audio, audioMaster: s?.fairlight?.master?.properties?.faderGain,
    recording: s?.recording?.status?.state, streaming: s?.streaming?.status?.state,
    macros: (s?.macro?.macroProperties || []).map((m, index) => m?.isValid ? ({ index, name: m.name }) : null).filter(Boolean),
  };
}
function existingSource(s, source) { if (!s?.inputs?.[source]) throw Error('Source is unavailable on the switcher'); }
export async function execute(atem, connected, r) {
  if (!connected || !atem.state) throw Error('ATEM is offline');
  const s = atem.state, me = s.video?.mixEffects?.[0], key = me?.upstreamKeyers?.[r.index], down = s.video?.downstreamKeyers?.[r.index];
  switch (r.action) {
    case 'preview': existingSource(s, r.source); return atem.changePreviewInput(r.source);
    case 'program': existingSource(s, r.source); return atem.changeProgramInput(r.source);
    case 'cut': return atem.cut();
    case 'auto': return atem.autoTransition();
    case 'fadeBlack': return atem.fadeToBlack();
    case 'transitionStyle': return atem.setTransitionStyle({ nextStyle: r.value });
    case 'transitionRate': return atem.setMixTransitionSettings({ rate: r.value });
    case 'transitionPosition': return atem.setTransitionPosition(r.value);
    case 'upstreamOnAir': if (!key) break; return atem.setUpstreamKeyerOnAir(r.value, 0, r.index);
    case 'upstreamFill': case 'upstreamCut': if (!key) break; existingSource(s, r.source); return r.action === 'upstreamFill' ? atem.setUpstreamKeyerFillSource(r.source, 0, r.index) : atem.setUpstreamKeyerCutSource(r.source, 0, r.index);
    case 'downstreamOnAir': if (!down) break; return atem.setDownstreamKeyOnAir(r.value, r.index);
    case 'downstreamTie': if (!down) break; return atem.setDownstreamKeyTie(r.value, r.index);
    case 'downstreamAuto': if (!down) break; return atem.autoDownstreamKey(r.index);
    case 'downstreamFill': case 'downstreamCut': if (!down) break; existingSource(s, r.source); return r.action === 'downstreamFill' ? atem.setDownstreamKeyFillSource(r.source, r.index) : atem.setDownstreamKeyCutSource(r.source, r.index);
    case 'superBox': if (!s.video?.superSources?.[0]?.boxes?.[r.index]) break; return atem.setSuperSourceBoxSettings({ enabled: r.value }, r.index, 0);
    case 'auxSource': if (s.video?.auxilliaries?.[r.index] === undefined) break; existingSource(s, r.source); return atem.setAuxSource(r.source, r.index);
    case 'mediaSource': if (!s.media?.players?.[r.index] || !s.media?.stillPool?.[r.still]?.isUsed) break; return atem.setMediaPlayerSource({ sourceType: 1, stillIndex: r.still }, r.index);
    case 'mediaPlayback': if (!s.media?.players?.[r.index]) break; return atem.setMediaPlayerSettings({ playing: r.value }, r.index);
    case 'audioMix': case 'audioFader': {
      const p = s.fairlight?.inputs?.[r.input]?.sources?.[r.source]?.properties;
      if (!p || (r.action === 'audioMix' && !p.supportedMixOptions?.includes(r.value))) break;
      return atem.setFairlightAudioMixerSourceProps(r.input, r.source, r.action === 'audioMix' ? { mixOption: r.value } : { faderGain: r.value });
    }
    case 'audioMaster': if (!s.fairlight?.master) break; return atem.setFairlightAudioMixerMasterProps({ faderGain: r.value });
    case 'startRecord': if (!s.recording || s.recording.status?.state !== 0) break; return atem.startRecording();
    case 'stopRecord': if (!s.recording || s.recording.status?.state !== 1) break; return atem.stopRecording();
    case 'startStream': if (!s.streaming || s.streaming.status?.state !== 1) break; return atem.startStreaming();
    case 'stopStream': if (!s.streaming || s.streaming.status?.state !== 4) break; return atem.stopStreaming();
    case 'macroRun': if (!s.macro?.macroProperties?.[r.index]?.isValid) break; return atem.macroRun(r.index);
    case 'macroStop': return atem.macroStop();
  }
  throw Error('This control is unavailable on the switcher');
}
