import { describe, expect, it } from 'vitest';
import { delayPresets } from '@/config/presets/delayPresets';
import { DEFAULTS, ENGINE, countOf, nudge, upgrade, warning } from '@/lib/audio/effects/delay/rules';
import { pageAt, pageOf, selection } from '@/lib/audio/effects/delay/listen';
import { key } from '@/lib/audio/effects/delay/notes';
import { measure, wave } from '../../public/worklets/delay/measure';

describe('the Delay window', () => {
  it('starts with three clear eighths and keeps the original preset ids and clocks', () => {
    expect(DEFAULTS).toMatchObject({ engine: 1, tempoSync: 1, noteDivision: 2, delayModel: 0, wet: 0.35, duck: 0.3, lowCut: 200 });
    expect(countOf(DEFAULTS)).toBe(3);
    const old = delayPresets.filter((p) => p.settings.engine === 0);
    expect(old.map((p) => p.id)).toEqual(['slapback', 'pingpong', 'dub', 'ambient', 'tape', 'chorus_echo', 'lofi_cassette', 'custom']);
    expect(old.map((p) => p.settings.tempoSync)).toEqual([0, 1, 1, 0, 0, 0, 0, 0]);
  });
  it('keeps a synced division on upgrade, finds a nearby one for milliseconds, and moves by length', () => {
    expect(upgrade({ ...ENGINE, tempoSync: 1, noteDivision: 9 }).noteDivision).toBe(9);
    expect(upgrade({ ...ENGINE, timeLeft: 0.36 })).toMatchObject({ engine: 1, noteDivision: 6 });
    expect(nudge(DEFAULTS, true, 'ArrowRight')).toEqual({ noteDivision: 6 });
    expect(countOf({ ...DEFAULTS, ...nudge(DEFAULTS, false, 'ArrowRight') })).toBe(4);
  });
  it('keeps a crossing note and a deleted choice does not stick to its neighbour', () => {
    const note = { patternId: 'p', instrumentId: 'i', noteId: 'a', beat: 7, d: 3 };
    const source = { score: [note, { ...note, beat: 16 }], counts: new Map([[key(note), 2]]), audio: [], song: { patterns: {} } };
    expect(pageOf(source, pageAt(12)).notes.map((v) => v.beat)).toEqual([-1]);
    expect(selection(source, { notes: [note, { ...note, noteId: 'gone' }] })).toEqual(new Set([key(note)]));
  });
  it('warns only from the measured excerpt, in order of priority', () => {
    const m = { peak: 0.1, rise: 6, echo: -5, bass: 2 };
    expect(warning(null, DEFAULTS)).toBeNull();
    expect(warning(m, DEFAULTS)[0]).toBe('over');
    expect(warning({ ...m, peak: 0 }, DEFAULTS)[0]).toBe('build');
    expect(warning({ ...m, peak: -1, echo: -14 }, DEFAULTS)[0]).toBe('bass');
    expect(warning({ ...m, peak: -1, echo: -14 }, ENGINE)).toBeNull();
  });
  it('uses a constant K-weighted gain and checks bass in the actual mix', () => {
    const rate = 44100, tone = (gain) => [0, 1].map(() => Float32Array.from({ length: rate }, (_, i) => gain * Math.sin(2 * Math.PI * 60 * i / rate)));
    const dry = tone(0.5), wet = tone(0.8), data = { rate, dry, wet, first: tone(0.6), mix: wet, base: dry, volume: 1, settings: DEFAULTS };
    const m = measure(data);
    expect(m).toEqual(measure(data));
    expect(m.gain).toBeCloseTo(1.6, 5);
    expect(m.bass).toBeCloseTo(4.08, 2);
    expect(m.rise).toBeCloseTo(9.54, 2);
    expect(wave({ dry, edges: [0, rate / 2, rate] })).toEqual(Float32Array.of(1, 1));
  });
});
