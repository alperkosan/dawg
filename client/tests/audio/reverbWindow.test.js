import { renderHook } from '@testing-library/react';
import { usePage } from '@/components/plugins/delay/useInsert';
import { describe, expect, it } from 'vitest';
import { DEFAULTS, ENGINE, upgrade, warning } from '@/lib/audio/effects/reverb/rules';
import { reverbPresets } from '@/config/presets/reverbPresets';
import { decayFor, ruler, strokes, tails } from '@/components/plugins/reverb/strip';
import { TempoMap } from '@/lib/automation/tempoMap';
import { room } from '../../public/worklets/delay/measure';

describe('Reverb window', () => {
  it('uses a null page until a hidden insert becomes visible', () => {
    const { result, unmount } = renderHook(() => usePage(null, false));
    expect(result.current.page).toBeNull();
    unmount();
  });
  it('keeps raw, new and legacy settings separate', () => {
    expect(DEFAULTS).toMatchObject({ engine: 1, direct: 1, wet: 0.42, distance: 0.35, reverbAlgorithm: 4, size: 0.74, decay: 1.22, lowCut: 180, duck: 0.24 });
    expect(ENGINE).toMatchObject({ engine: 0, wet: 0.25, size: 0.6, decay: 1.9 });
    expect(reverbPresets).toHaveLength(16);
    for (const { settings } of reverbPresets) {
      expect(settings.engine).toBe(0);
      const { wet, decay, size, reverbAlgorithm, width, lowCut } = settings;
      expect(upgrade(settings)).toMatchObject({ engine: 1, direct: 1, wet, decay, size, reverbAlgorithm, width, lowCut });
    }
    expect(upgrade({ ...ENGINE, wet: 1 })).toMatchObject({ direct: 0, wet: 1 });
  });
  const map = new TempoMap(120, [{ beat: 10, bpm: 60 }, { beat: 17, bpm: 135 }]);
  const n = { key: 'a', beat: -1, onset: 7, len: 2, sound: 'piano', selectable: true };
  const q = { beats: 8, from: 8, map, notes: [n, { ...n, key: 'b', len: 5 }, { ...n, key: 'c', sound: 'hat', beat: -0.998 }] };
  it('starts each tail at its own note end, even for one chord on two pages', () => {
    const { notes, time, off } = tails(q, new Set(['b']), DEFAULTS, 48000);
    expect(strokes(notes).map((s) => s.keys)).toEqual([['a', 'b'], ['c']]);
    expect(notes.map((v) => v.shared)).toEqual([true, false, true]);
    expect(off).toBe(4);
    for (const v of notes) expect(map.secondsBetween(q.from + v.off, q.from + v.end)).toBeCloseTo(time, 8);
    expect(notes[0].end - notes[0].off).toBeGreaterThan(notes[1].end - notes[1].off);
  });
  it('inverts the compressed ruler with the same tempo map, even after the second bar', () => {
    const grid = ruler(q, 350, 30, 11), rate = 44100;
    for (const off of [1, 7.8, 11]) for (const decay of [0.1, 1.22, 2.74, 20]) {
      const a = { ...DEFAULTS, decay };
      const { time } = tails(q, new Set(), a, rate);
      const endpoint = grid.at(map.beatAfter(q.from + off, time) - q.from);
      expect(decayFor({ ...grid, endpoint, off, rate, a, q }, 0)).toBe(decay);
    }
  });
  it('warns only about a new overload or audible added bass, with fixed K gain', () => {
    const rate = 44100, tone = (g) => [0, 1].map(() => Float32Array.from({ length: rate }, (_, i) => g * Math.sin(120 * Math.PI * i / rate)));
    const read = (a, b) => room({ dry: tone(a), wet: tone(b), base: tone(a), mix: tone(b), rate, volume: 1 });
    expect(read(0.5, 0.8)).toEqual(read(0.5, 0.8));
    expect(read(0.5, 0.8).gain).toBeCloseTo(1.6);
    expect(warning(read(0.5, 0.8))).toBe('bass');
    expect(warning(read(0.9, 1.1))).toBe('peak');
    expect(warning(read(1.1, 1.2))).toBeNull();
    expect(warning(read(0.001, 0.003))).toBeNull();
    expect(warning(read(0.5, 0.5))).toBeNull();
  });
});
