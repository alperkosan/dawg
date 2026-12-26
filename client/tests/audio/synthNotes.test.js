import { describe, expect, it } from 'vitest';
import { ZenithSynth } from '@/lib/audio/synth/ZenithSynth';
import { VASynth } from '@/lib/audio/synth/VASynth';
import { fakeContext, madeOf } from './fakeAudio';

const osc = (more) => ({ enabled: true, waveform: 'sine', level: 0.5, ...more });
const off = { enabled: false };
const env = (more) => ({ attack: 0.01, decay: 0.1, sustain: 0.5, release: 0.2, velocitySensitivity: 0, ...more });
const sound = (more) => ({
  oscillators: [osc(), off, off, off],
  filter: { type: 'lowpass', cutoff: 1000, resonance: 1, envelopeAmount: 0, keyTracking: 0, drive: 0 },
  filterEnvelope: env(), amplitudeEnvelope: env(), voiceMode: 'mono', portamento: 0, legato: false, ...more,
});
const voice = (Synth, context, more) => {
  const synth = new Synth(context);
  synth.loadPreset(sound(more));
  return synth;
};

describe('the first samples of a note', () => {
  it.each([
    ['Nova', ZenithSynth, {}],
    ['Nova with FM', ZenithSynth, { fm: { enabled: true, depth: 1, ratio: 2 } }],
    ['Nova unison', ZenithSynth, { oscillators: [osc({ unisonVoices: 3 }), off, off, off] }],
    ['Volt', VASynth, {}],
  ])('%s starts at its own pitch, not at the 440 Hz of a new oscillator', (_, Synth, more) => {
    const context = fakeContext();
    voice(Synth, context, more).noteOn(29, 100, 0.5);
    const tones = madeOf(context, 'Oscillator').filter((node) => node.started === 0.5);
    expect(tones.length).toBeGreaterThan(0);
    for (const { frequency } of tones) {
      expect(frequency.events[0]).toEqual(['value', frequency.now]);
      expect(frequency.now).not.toBe(440);
    }
  });
});
