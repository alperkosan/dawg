import { describe, expect, it, vi } from 'vitest';
import { findLost, momentOf } from '@/features/mixer/listen/LossMeter';
import { kWeight } from '@/features/mixer/reference/mixMeasure';
import { ListeningOutput } from '@/lib/audio/ListeningOutput';
import { onListeningLevel, setListeningVolume, speakers } from '@/lib/audio/speakers';

describe('K weighting of a frequency', () => {
  it('follows the standard: nothing at 1 kHz but its 0.7 dB, more on top, less at the bottom', () => {
    const at = (hz) => 10 * Math.log10(kWeight(hz, 48000));
    expect(at(1000)).toBeCloseTo(0.7, 1);
    expect(at(10000)).toBeCloseTo(4, 0);
    expect(at(40)).toBeLessThan(-5);
  });
});

describe('what a speaker loses', () => {
  const spectrum = (...levels) => Float32Array.from([-Infinity, ...levels]);
  const flat = [0, 1, 1];

  it('takes nothing from a sound that is the same on both sides', () => {
    const x = spectrum(-20, -30);
    const { mixed, heard } = momentOf(x, x, x, flat, flat);
    expect(heard).toBeCloseTo(mixed, 10);
  });

  it('hears a sound vanish when its sides cancel', () => {
    const { mixed, heard } = momentOf(spectrum(-20, -20), spectrum(-20, -20), spectrum(-120, -120), flat, flat);
    expect(heard / mixed).toBeLessThan(1e-9);
  });

  it('names the bass on a phone, not the melody', () => {
    const lost = findLost([
      { id: 'bass', mixed: 1, heard: 0.001 }, { id: 'melody', mixed: 1, heard: 0.8 }, { id: 'hat', mixed: 0.1, heard: 0.1 },
    ], 'phone');
    expect(lost.map((l) => l.id)).toEqual(['bass']);
    expect(lost[0].loss).toBeLessThan(-25);
  });

  it('does not count what every channel loses alike', () => {
    expect(findLost([{ id: 'a', mixed: 1, heard: 0.1 }, { id: 'b', mixed: 1, heard: 0.1 }], 'phone')).toEqual([]);
  });

  it('leaves out channels nobody would miss, and silence', () => {
    expect(findLost([{ id: 'loud', mixed: 1, heard: 1 }, { id: 'faint', mixed: 1e-5, heard: 0 }, { id: 'off', mixed: 0, heard: 0 }], 'mono')).toEqual([]);
    expect(findLost([{ id: 'off', mixed: 0, heard: 0 }], 'mono')).toEqual([]);
    expect(findLost([], 'mono')).toEqual([]);
  });
});

describe('the listening output', () => {
  const context = () => {
    const node = () => ({
      gain: { value: 1, cancelScheduledValues() {}, setTargetAtTime(v) { this.value = v; } },
      frequency: {}, Q: {}, out: new Set(),
      connect(to) { this.out.add(to); }, disconnect(to) { if (to) this.out.delete(to); else this.out.clear(); },
    });
    return { currentTime: 0, destination: node(), createGain: node, createBiquadFilter: node };
  };

  it('goes to a phone and back without leaving anything behind', () => {
    vi.useFakeTimers();
    const output = new ListeningOutput(context());
    output.setSpeaker('phone');
    expect(output.direct.gain.value).toBe(0);
    expect(output.input.out.size).toBe(2);
    output.setSpeaker('mono');
    vi.runAllTimers();
    expect(output.input.out.size).toBe(2);
    output.setSpeaker('normal');
    vi.runAllTimers();
    expect(output.direct.gain.value).toBe(1);
    expect([...output.input.out]).toEqual([output.direct]);
    vi.useRealTimers();
  });

  it('ignores a speaker it does not know', () => {
    const output = new ListeningOutput(context());
    output.setSpeaker('fridge');
    expect(output.speaker).toBe('normal');
  });

  it('plays every speaker, and every other sound, at the listening volume', () => {
    const studio = context();
    const preview = context();
    const output = new ListeningOutput(studio);
    output.setSpeaker('phone');
    expect(output.direct.out).toEqual(new Set([speakers(studio)]));
    expect(output.path.at(-1).out).toEqual(new Set([speakers(studio)]));

    let player;
    const stop = onListeningLevel((level) => { player = level; });
    expect(player).toBe(1);
    speakers(preview);
    setListeningVolume(50);
    expect([speakers(studio).gain.value, speakers(preview).gain.value, player]).toEqual([0.25, 0.25, 0.25]);
    expect(speakers(context()).gain.value).toBe(0.25); // one that opens later
    stop();
    setListeningVolume(100);
    expect(player).toBe(0.25);
  });
});
