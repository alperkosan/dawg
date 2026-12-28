import { describe, expect, it } from 'vitest';
import { useArrangementStore } from '@/store/useArrangementStore';
import { calculatePatternLoopLength } from '@/lib/utils/patternUtils';
import { notesIn } from '@/lib/audio/effects/delay/notes';
import { delayPresets } from '@/config/presets/delayPresets';
import { DEFAULTS, ENGINE, countOf, nudge, upgrade, warning } from '@/lib/audio/effects/delay/rules';
import { pageAt, pageOf, selection } from '@/lib/audio/effects/delay/listen';
import { routeOf } from '@/lib/audio/effects/delay/route';
import { key } from '@/lib/audio/effects/delay/notes';
import { measure, wave } from '../../public/worklets/delay/measure';

describe('the Delay window', () => {
  it('starts with three clear eighths and keeps the original preset ids and clocks', () => {
    expect(DEFAULTS).toMatchObject({ engine: 1, direct: 1, tempoSync: 1, noteDivision: 2, delayModel: 0, wet: 0.35, duck: 0.3, lowCut: 200 });
    expect(countOf(DEFAULTS)).toBe(3);
    expect(delayPresets.filter((p) => p.settings.engine).map((p) => p.settings.direct)).toEqual([1, 1, 1, 1]);
    const old = delayPresets.filter((p) => p.settings.engine === 0);
    expect(old.map((p) => p.id)).toEqual(['slapback', 'pingpong', 'dub', 'ambient', 'tape', 'chorus_echo', 'lofi_cassette', 'custom']);
    expect(old.map((p) => p.settings.tempoSync)).toEqual([0, 1, 1, 0, 0, 0, 0, 0]);
  });
  it('preserves the old ratio up to unity, including both clocks and a fully wet return', () => {
    for (const [timing, wet, level] of [[0, 0.25, 1 / 3], [1, 0.35, 0.35], [1, 0.6, 0.75], [1, 0.8, 1], [0, 1, 1], [1, 1, 1]]) {
      const changed = upgrade({ ...ENGINE, timing, wet });
      expect(changed.direct).toBe(wet === 1 ? 0 : 1);
      expect(changed.wet).toBeCloseTo(level, 7);
    }
  });

  it('only treats a channel without its own instrument or recording as a parallel return', () => {
    const tracks = [{ id: 'a', sends: [{ busId: 'r' }, { busId: 'master' }] }];
    expect(routeOf('r', tracks, [], []).send).toBe(true);
    expect(routeOf('a', tracks, [], []).send).toBe(false);
    expect(routeOf('master', tracks, [], []).send).toBe(false);
    expect(routeOf('r', tracks, [{ mixerTrackId: 'r', muted: true }], []).send).toBe(false);
    expect(routeOf('r', tracks, [], [{ type: 'audio', mixerChannelId: 'r' }]).send).toBe(false);
  });

  it('keeps a synced division on upgrade, finds a nearby one for milliseconds, and moves by length', () => {
    expect(upgrade({ ...ENGINE, tempoSync: 1, noteDivision: 9 }).noteDivision).toBe(9);
    expect(upgrade({ ...ENGINE, timeLeft: 0.36 })).toMatchObject({ engine: 1, noteDivision: 6 });
    expect(nudge(DEFAULTS, true, 'ArrowRight')).toEqual({ noteDivision: 6 });
    expect(countOf({ ...DEFAULTS, ...nudge(DEFAULTS, false, 'ArrowRight') })).toBe(4);
  });
  it('follows setPatternData on full clips and the note-derived length on an open pattern', () => {
    const before = useArrangementStore.getState();
    try {
      const hit = (time) => ({ time, startTime: time, id: String(time), length: 1 });
      const p = { id: 'p', settings: { length: 16 }, data: { i: [hit(0)] } };
      const clip = { type: 'pattern', patternId: 'p', startTime: 0, duration: 4 };
      useArrangementStore.setState({ patterns: { p }, arrangementClips: [clip] });
      before.setPatternData({ p: { i: [hit(0), hit(19)] } });
      const { patterns, arrangementClips } = useArrangementStore.getState();
      const duration = calculatePatternLoopLength(patterns.p) / 4;
      expect(duration).toBe(8);
      expect(arrangementClips[0].duration).toBe(duration);
      const read = (clips) => notesIn({ patterns, clips, instruments: [{ id: 'i', mixerTrackId: 't' }], tracks: [{ id: 't' }] }, 't');
      expect(read(arrangementClips).map((n) => n.beat)).toEqual([0, 4.75]);
      expect(read([{ ...clip, loop: true, duration }])).toEqual(read(arrangementClips));
    } finally { useArrangementStore.setState(before); }
  });

  it('keeps a crossing note and a deleted choice does not stick to its neighbour', () => {
    const note = { patternId: 'p', instrumentId: 'i', noteId: 'a', beat: 7, d: 3 };
    const source = { score: [note, { ...note, beat: 16 }], counts: new Map([[key(note), 2]]), audio: [], song: { patterns: {} } };
    expect(pageOf(source, pageAt(12)).notes.map((v) => v.beat)).toEqual([-1]);
    expect(selection(source, { notes: [note, { ...note, noteId: 'gone' }] })).toEqual(new Set([key(note)]));
  });
  it('warns only from the measured excerpt, in order of priority', () => {
    const m = { peak: 0.4, beforePeak: -1, safeWet: 0.2, rise: 6, echo: -5, bass: 2 };
    expect(warning(null, DEFAULTS)).toBeNull();
    expect(warning(m, DEFAULTS)).toEqual(['over', 'quieter', { wet: 0.2 }]);
    expect(warning({ ...m, beforePeak: 0.3, rise: 0, bass: 0 }, DEFAULTS)).toBeNull();
    expect(warning({ ...m, peak: 0 }, DEFAULTS)[0]).toBe('build');
    expect(warning({ ...m, peak: -1, echo: -14 }, DEFAULTS)[0]).toBe('bass');
    expect(warning({ ...m, peak: -1, echo: -14 }, ENGINE)).toBeNull();
  });
  it('limits the added peak and measures the previous note only through the open gate', () => {
    const rate = 44100, pair = (amp) => [0, 1].map(() => new Float32Array(rate).fill(amp));
    const dry = pair(0.8), wet = pair(1.6), settings = { ...DEFAULTS, direct: 1, lowCut: 0, duck: 0, wet: 1 };
    const data = { dry, wet, first: wet, base: dry, mix: wet, settings, volume: 1, rate };
    const spill = (v) => ({ voices: pair(v), turns: [{ frame: 100, open: true }], bpm: 120 });
    const m = measure({ ...data, spill: spill(0.3) });
    expect(m.ringing).toBe(true);
    expect(measure({ ...data, spill: spill(0.001) }).ringing).toBe(false);
    expect(m.safeWet).toBeGreaterThan(0);
    expect(0.8 * (1 + m.safeWet)).toBeLessThanOrEqual(1);
    expect(measure({ ...data, mix: dry, settings: { ...settings, direct: 0 } }).rise).toBeCloseTo(0);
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
