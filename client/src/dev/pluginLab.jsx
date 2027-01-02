// Every stylesheet of the app, so a leaking global rule shows up here and not only in the studio
import.meta.glob('/src/**/*.css', { eager: true });
/**
 * Plugin lab (dev server only): one plugin window with its real processor and a test loop.
 *   /plugin-lab.html?fx=Compressor            at its initial size
 *   &min=1  at its minimum size    &set={"mix":50}  start with settings
 *   &sound=1  audible (click the page once if the browser holds audio back)
 * window.lab.settings() returns the stored settings.
 */
import React, { Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import '@/index.css';
import '@/styles/main.css';
import { pluginRegistry } from '@/config/pluginConfig';
import { effectRegistry } from '@/lib/audio/EffectRegistry';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { WindowFrameContext } from '@/components/layout/WindowFrameContext';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';

const query = new URLSearchParams(location.search);
const type = query.get('fx') || 'Compressor';
const definition = pluginRegistry[type];
const settings = { ...definition.defaultSettings, ...JSON.parse(query.get('set') || '{}') };

/** Two seconds at 120 BPM: kick, snare, hats, bass, a wide chord. `only: 'kick'` for the kick alone. */
function loop(ctx, only) {
  const sr = ctx.sampleRate;
  const buffer = ctx.createBuffer(2, sr * 2, sr);
  const [L, R] = [buffer.getChannelData(0), buffer.getChannelData(1)];
  let seed = 1;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 1073741823.5) - 1;
  for (let i = 0; i < L.length; i++) {
    const t = i / sr;
    const beat = t % 0.5;
    const kick = Math.sin(2 * Math.PI * (48 * beat + 9 * (1 - Math.exp(-beat * 32)))) * Math.exp(-beat * 9) * 0.75;
    const back = (t + 0.5) % 1;
    const snare = noise() * Math.exp(-back * 17) * 0.28;
    const hat = noise() * Math.exp(-(t % 0.25) * 60) * 0.12;
    const bass = Math.sin(2 * Math.PI * 55 * t) * 0.16 * Math.min(1, beat * 12);
    const chord = (d) => [220, 277.18, 329.63].reduce((s, f) => s + Math.sin(2 * Math.PI * f * d * t), 0) * 0.05;
    if (only === 'kick') { L[i] = R[i] = kick; continue; }
    L[i] = kick + snare + hat * 1.3 + bass + chord(1);
    R[i] = kick + snare + hat * 0.6 + bass + chord(1.003);
  }
  return buffer;
}

async function start() {
  const ctx = new AudioContext();
  const node = await effectRegistry.createEffectNode(type, ctx, settings);
  const source = ctx.createBufferSource();
  source.buffer = loop(ctx);
  source.loop = true;
  const out = ctx.createGain();
  out.gain.value = query.get('sound') ? 0.8 : 0;
  // What goes into the plugin, for windows that show the sound before it
  const before = ctx.createGain();
  node.inputNode = before;
  source.connect(before).connect(node).connect(out).connect(ctx.destination);
  source.start();
  // The channel "Kick" plays the kick alone, silently, for windows that compare with another channel
  const kick = ctx.createBufferSource();
  kick.buffer = loop(ctx, 'kick');
  kick.loop = true;
  const kickOut = ctx.createGain();
  kick.connect(kickOut);
  kick.start();
  addEventListener('pointerdown', () => ctx.resume());

  const track = { id: 'lab', name: 'Nylon Guitar', type: 'track', insertEffects: [{ id: 'fx', type, settings, bypass: false }] };
  const others = ['Kick', 'Vocal'].map((name) => ({ id: name, name, type: 'track', insertEffects: [] }));
  AudioEngineGlobal.set({ audioContext: ctx, mixerInserts: new Map([['lab', { effects: new Map([['fx', { id: 'fx', type, node }]]) }], ['Kick', { output: kickOut, effects: new Map() }]]) });
  useMixerStore.setState({ mixerTracks: [track, ...others] });
  usePlaybackStore.setState({ isPlaying: true });
  useMixerStore.subscribe((s) => {
    const fx = s.mixerTracks[0].insertEffects[0];
    Object.entries(fx.settings).forEach(([key, value]) => {
      const param = node.parameters.get(key);
      if (param && Number.isFinite(Number(value))) param.value = Number(value);
    });
  });
  window.lab = { ctx, node, settings: () => useMixerStore.getState().mixerTracks[0].insertEffects[0].settings };

  const size = query.get('min') ? definition.minSize : definition.initialSize;
  const frame = { onMinimize() {}, onMaximize() {}, onClose() {}, isMaximized: false };
  const UI = definition.uiComponent;
  function Lab() {
    const effect = useMixerStore((s) => s.mixerTracks[0].insertEffects[0]);
    return (
      <WindowFrameContext.Provider value={frame}>
        <div id="window" style={{ ...size, position: 'absolute', left: 20, top: 20, borderRadius: 10, overflow: 'hidden' }}>
          <Suspense fallback={null}><UI trackId="lab" effect={effect} effectNode={node} definition={definition} /></Suspense>
        </div>
      </WindowFrameContext.Provider>
    );
  }
  createRoot(document.getElementById('root')).render(<Lab />);
}

start();
