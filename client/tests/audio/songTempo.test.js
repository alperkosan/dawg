import { describe, it, expect, beforeEach } from 'vitest';
import { EffectService } from '../../src/lib/services/EffectService';
import { AudioEngineGlobal } from '../../src/lib/core/AudioEngineGlobal';
import { followTransport } from '../../src/lib/audio/effects/songTempo';

/** A synced effect must stay on the song when a preset, with its default 120 BPM, is loaded. */
describe('loading a preset keeps the song tempo', () => {
  let written;
  const send = (settings) => Object.entries(settings).forEach(([k, v]) => EffectService.updateEffectParam('t', 'fx', k, v));

  beforeEach(() => {
    written = {};
    const effect = { type: 'ModernDelay', settings: {}, node: { updateParameter: (k, v) => { written[k] = v; } } };
    const engine = { audioContext: { currentTime: 0 }, mixerInserts: new Map([['t', { effects: new Map([['fx', effect]]) }]]) };
    AudioEngineGlobal.get = () => engine;
    followTransport({ bpm: 90, isPlaying: false, on() {} });
  });

  it('synced: the song tempo, in either order', () => {
    send({ tempoSync: 1, bpm: 120 });
    expect(written.bpm).toBe(90);
    send({ bpm: 120, tempoSync: 1 });
    expect(written.bpm).toBe(90);
  });

  it('not synced: its own tempo', () => {
    send({ bpm: 128, tempoSync: 0 });
    expect(written.bpm).toBe(128);
  });
});
