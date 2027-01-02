import { beforeEach, describe, expect, it, vi } from 'vitest';
import { places } from '@/lib/listening/paint';
import { secondsIn, sides } from '@/features/mixer/analysis/analysisStore';
import { eqHere, widthOf } from '@/features/mixer/analysis/eqHere';
import { useMixerStore } from '@/store/useMixerStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { undoMixer } from '@/store/mixerHistory';
import { EQCalculations } from '@/lib/audio/EQCalculations';
import { gridOf } from '@/lib/audio/songPart';

describe('a place in the picture', () => {
  const view = { w: 878, h: 420, bar: 5, bars: 4, low: 24, high: 124 };
  it('is the same bar, step and note both ways', () => {
    const p = places(view), { bar, step, note } = p.at(p.x(6, 4.5), p.y(60));
    expect([bar, step, note].map((v) => Math.round(v * 100) / 100)).toEqual([6, 4.5, 60]);
    expect(p.at(10, 10)).toBeNull();
  });
  it('is found in both songs, each at its own tempo and bar', () => {
    const both = sides({ mine: { grid: { bpm: 90, start: -32 }, bar: 13, bars: 4, buffer: 'a' }, place: { of: 'b', grid: { bpm: 120, start: 0.5 }, bar: 12 }, result: { late: 12, gain: 3 } });
    expect(secondsIn(both.mine, 4, 8)[0]).toBeCloseTo(-32 + 0.012 + (12 * 16 + 4) * (15 / 90), 6);
    expect(secondsIn(both.reference, 4, 8)[1]).toBeCloseTo(0.5 + (11 * 16 + 8) * (15 / 120), 6);
  });
});

describe('bars in a song', () => {
  it('are even as long as the tempo is', () => expect(gridOf({}, 93, 5, 4)).toEqual({ bpm: 93, start: 0 }));
});

describe('an EQ at a place', () => {
  const before = useMixerStore.getState(), tracks = () => useMixerStore.getState().mixerTracks, eq = (id) => tracks().find((t) => t.id === id).insertEffects.find((fx) => fx.type === 'MultiBandEQ');
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    useMixerStore.setState({ ...before, mixerTracks: [{ id: 'bass', name: 'Bass', type: 'track', volume: 0, pan: 0, sends: [], insertEffects: [{ id: 'fx', type: 'MultiBandEQ', bypass: false, settings: { bands: [{ id: 'low', type: 'highpass', frequency: 30, gain: 0, q: 0.71, active: true }] } }] }] });
  });

  it('puts one band there, as wide as the place, and opens the window', () => {
    eqHere('bass', [60, 120]);
    const { bands } = eq('bass').settings, [cut, band] = bands;
    expect(cut.frequency).toBe(30);
    expect(band).toMatchObject({ type: 'peaking', frequency: 85, gain: 0, q: 1.4 });
    expect(usePanelsStore.getState().panels['effect-fx'].isOpen).toBe(true);
  });
  it('takes the band that works there already instead of another one', () => {
    eqHere('bass', [60, 120], -3); eqHere('bass', [60, 120], -2);
    expect(eq('bass').settings.bands).toHaveLength(2);
    expect(eq('bass').settings.bands[1].gain).toBe(-5);
  });
  it('is one step to take back', () => {
    eqHere('bass', [60, 120], -3); undoMixer();
    expect(eq('bass').settings.bands).toHaveLength(1);
  });
  it('has done half of it at the edges of the place', () => {
    for (const [low, high] of [[60, 120], [200, 300], [1000, 4000]]) {
      const c = EQCalculations.calculateBiquadCoefficients('peaking', Math.sqrt(low * high), -6, widthOf(low, high), 44100);
      const at = (hz) => EQCalculations.getFrequencyResponse(c, hz, 44100).magnitudeDB;
      expect(at(Math.sqrt(low * high))).toBeCloseTo(-6, 1);
      expect(at(high)).toBeLessThan(-2); expect(at(high)).toBeGreaterThan(-4.2);
    }
  });
});
