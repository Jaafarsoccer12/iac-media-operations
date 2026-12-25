import React, { useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import AudioMixer from '../src/components/audio-mixer';
import type { Profile } from '../src/lib/types';

function MixerPage({ embedded }: { embedded: boolean }) {
  const [state, setState] = useState<{ userId: string; people: Profile[] } | string | null>(null);
  useEffect(() => {
    let active = true;
    fetch('/api/bootstrap', { cache: 'no-store' }).then(async (response) => {
      if (!response.ok) throw new Error('Sign in to Media Operations to open the mixer.');
      const result = await response.json();
      if (!result.context?.user?.id || !Array.isArray(result.data?.profiles)) throw new Error('Your account could not be loaded.');
      if (active) setState({ userId: result.context.user.id, people: result.data.profiles });
    }).catch((error) => { if (active) setState(error.message || 'The mixer could not be opened.'); });
    return () => { active = false; };
  }, []);
  return <div className="recovery-mixer-page"><header>{!embedded && <a href="/">← Media Operations</a>}<h1>Audio Mixer</h1></header>{state === null ? <p>Connecting to the mixer…</p> : typeof state === 'string' ? <p role="alert">{state} <a href="/">Return to sign in</a></p> : <AudioMixer userId={state.userId} people={state.people} />}</div>;
}
declare global { interface Window { iacMixerMount?: (element: HTMLElement, embedded: boolean) => void; iacMixerUnmount?: () => void } }
let root: Root | null = null;
window.iacMixerMount = (element, embedded) => {
  if (root) root.unmount();
  root = createRoot(element);
  root.render(<MixerPage embedded={embedded} />);
};
window.iacMixerUnmount = () => { root?.unmount(); root = null; };
const standalone = document.getElementById('mixer-root');
if (standalone) window.iacMixerMount(standalone, false);
