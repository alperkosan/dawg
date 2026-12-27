import { describe, expect, it } from 'vitest';
import { RATE, barsOf, hitsOf, isSilent, movesOf, partFor } from '@/lib/audio/effects/limiter/listen';
import { DEFAULTS, ENGINE, advise, crushed, cutAt, cutTo, evenly, gainFor, gainsFor, hardestBars, isOlder, isQuiet, judge, levelsFor, pointAt, stickingOut, toneOf, topOf } from '@/lib/audio/effects/limiter/rules';
import { automationPlan, positionOf } from '@/lib/automation/songAutomation';
import { tempoMapOf, tempoTarget } from '@/lib/automation/tempoMap';

const note = (step, pitch = 60, more = {}) => ({ id: `${step}-${pitch}`, startTime: step, time: step, pitch, length: 1, velocity: 100, ...more });
const fx = (id, type = 'Compressor', more = {}) => ({ id, type, bypass: false, settings: {}, ...more });
function song({ clips, plan = new Map(), bpm = 120, tracks = {}, instruments } = {}) {
  const patterns = { a: { settings: { length: 32 }, data: { kick: [note(0), note(8), note(16, 60, { isMuted: true })], layer: [note(0)], keys: [note(0), note(4)], kit: [note(4, 36), note(12, 38), note(14, 42)] } } }, all = clips || [{ id: 'c', type: 'pattern', patternId: 'a', startTime: 0, duration: 16 }];
  return {
    line: 'song', clips: all, patterns, bpm, plan, map: tempoMapOf(plan, bpm), beats: Math.max(0, ...all.map((c) => c.startTime + c.duration)),
    instruments: instruments || [{ id: 'kick', name: 'Big Kick', type: 'sample', mixerTrackId: 't1' }, { id: 'layer', name: 'Kick Top', type: 'sample', mixerTrackId: 't1' }, { id: 'keys', name: 'Keys', type: 'synth', mixerTrackId: 't2' }, { id: 'kit', name: 'Kit', type: 'sample', mixerTrackId: 't3', multiSamples: [{}], pads: [{ note: 36, name: 'Snare' }, { note: 38, name: 'Clap' }, { note: 42, name: 'Hat' }] }],
    tracks: { master: { id: 'master', gain: 2, pan: 0.2, insertEffects: [fx('eq', 'MultiBandEQ'), fx('lim', 'Limiter'), fx('rev', 'ModernReverb')] }, t1: { id: 't1', gain: 1, output: 'bus-d', insertEffects: [], sends: [] }, t2: { id: 't2', gain: 1, output: 'master', insertEffects: [fx('k', 'Limiter')], sends: [{ busId: 'bus-r', level: 0.4 }] }, t3: { id: 't3', gain: 1, output: 'master', insertEffects: [], sends: [] }, 'bus-d': { id: 'bus-d', gain: 0.5, output: 'master', insertEffects: [fx('bl', 'Limiter')], sends: [] }, 'bus-r': { id: 'bus-r', gain: 1, output: 'master', insertEffects: [fx('rl', 'Limiter')], sends: [] }, ...tracks },
  };
}

describe('the song as it arrives at a Limiter', () => {
  it('goes through what stands in front of it on the master, and nothing behind', () => {
    const { options, master, players } = partFor(song(), ['master', 'lim']);
    expect(master).toBe(true);
    expect(options.mixerTracks.master).toMatchObject({ gain: 1, pan: 0 });
    expect(options.mixerTracks.master.insertEffects.map((e) => e.id)).toEqual(['eq']);
    expect(options.mixerTracks.t2.insertEffects).toHaveLength(1);
    expect(players).toHaveLength(4);
  });

  it('takes only what plays into a channel, into a group, or is sent to it', () => {
    const own = partFor(song(), ['t2', 'k']);
    expect(own.players.map((i) => i.id)).toEqual(['keys']);
    expect(own.options.mixerTracks.t2).toMatchObject({ gain: 1, sends: [], insertEffects: [] });
    expect(own.options.mixerTracks.master).toBeUndefined();
    expect(partFor(song(), ['bus-d', 'bl']).players.map((i) => i.id)).toEqual(['kick', 'layer']);
    const sent = partFor(song(), ['bus-r', 'rl']);
    expect(sent.players.map((i) => i.id)).toEqual(['keys']);
    expect(sent.options.mixerTracks.t2).toMatchObject({ silent: true, output: null, sends: [{ busId: 'bus-r' }] });
    expect(isSilent(sent)).toBe(false);
    expect(isSilent(partFor(song({ clips: [] }), ['master', 'lim']))).toBe(true);
  });

  it('is another song only when something in front of it changed', () => {
    const name = (s, at = ['master', 'lim']) => partFor(s, at).name, base = song();
    expect(name(song())).toBe(name(base));
    const behind = song(); behind.tracks.master.insertEffects[2].settings = { wet: 1 }; behind.tracks.master.gain = 0.5; behind.tracks.master.insertEffects[1].settings = { gain: 9 };
    expect(name(behind)).toBe(name(base));
    for (const change of [(s) => { s.tracks.t1.gain = 0.7; }, (s) => { s.tracks.master.insertEffects[0].settings = { x: 1 }; }, (s) => { s.patterns.a.data.keys.push(note(9)); }, (s) => { s.bpm = 121; }, (s) => { s.tracks.t3.mute = true; }, (s) => { s.instruments[2] = { ...s.instruments[2], preset: 'x' }; }]) { const s = song(); change(s); expect(name(s)).not.toBe(name(base)); }
    const quiet = song(); quiet.tracks.t3.gain = 0.1;
    expect(name(quiet, ['t2', 'k'])).toBe(name(base, ['t2', 'k'])); // another channel is nothing to it
  });

  it('keeps the automation that is heard on the way, not that of its own fader or behind it', () => {
    const lane = (target) => ({ type: 'automation', id: JSON.stringify(target), startTime: 0, duration: 8, offset: 0, target: { min: 0, max: 1, ...target }, points: [{ time: 0, value: 0 }, { time: 8, value: 1 }] });
    const plan = automationPlan([lane({ kind: 'channel', channelId: 'master', key: 'volume' }), lane({ kind: 'effect', channelId: 'master', effectId: 'eq', key: 'wet' }), lane({ kind: 'effect', channelId: 'master', effectId: 'rev', key: 'wet' }), lane({ kind: 'effect', channelId: 'master', effectId: 'lim', key: 'gain' }), lane({ kind: 'channel', channelId: 't2', key: 'volume' })]), s = song({ plan });
    expect([...partFor(s, ['master', 'lim']).options.automation.keys()]).toEqual(['effect:master:eq:wet', 'channel:t2:volume']);
    const moves = movesOf(s, ['master', 'lim'], DEFAULTS, 4 * RATE);
    expect(Object.keys(moves)).toEqual(['gain']);
    expect(moves.gain.values[0]).toBe(0);
    expect(moves.gain.values.at(-1)).toBeCloseTo(1, 2);
    expect(movesOf(s, ['t2', 'k'], DEFAULTS, RATE)).toBeNull();
  });

  it('knows bars and hits wherever the tempo goes', () => {
    const target = tempoTarget(120), plan = automationPlan([{ type: 'automation', id: 't', startTime: 0, duration: 16, offset: 0, target, points: [{ time: 0, value: positionOf(target, 120) }, { time: 16, value: positionOf(target, 180) }] }]), s = song({ plan }), bars = barsOf(s), still = barsOf(song());
    expect(still.map((b) => b.at)).toEqual([0, 2, 4, 6].map((t) => t * RATE));
    expect(bars).toHaveLength(4);
    for (const bar of bars) expect(bar.at).toBe(Math.round(s.map.secondsAt(bar.beat) * RATE));
    expect(bars[3].at).toBeLessThan(still[3].at);
    const hits = hitsOf(s, partFor(s, ['master', 'lim']));
    expect(hits.map((h) => h.kind)).toEqual(['kick', 'snare', 'kick', 'clap', 'kick', 'snare', 'kick', 'clap']); // two layers of a kick are one, a muted note and a hat are none
    expect(hits[4].at).toBe(Math.round(s.map.secondsAt(8) * RATE)); // the pattern begins again
    expect(hits[0].track).toBe('t1');
  });
});

describe('what the numbers mean', () => {
  const point = (gain, worst, pumping = 0, dirt = -60) => ({ gain, loudness: -18 + gain, truePeak: -1, pumping, dirt, lost: Float32Array.of(worst, worst / 2, 0), tops: new Float32Array(8), cut: new Float32Array(8) });
  const points = [point(0, 0), point(2, 0.5, 0.4), point(4, 1.5, 1), point(6, 3, 1.8), point(8, 5, 3)], before = { loudness: -18, truePeak: -2, peak: -2, length: 80 }, hits = [{ at: 0, kind: 'kick' }, { at: 30, kind: 'snare' }, { at: 60, kind: 'kick' }], advice = advise(points);
  const say = (gain, more = {}) => judge({ settings: { ...DEFAULTS, gain }, point: pointAt(points, 'gain', gain), before, advice, hits, peaks: null, ...more });

  it('suggests the loudest place without harm and says what comes behind it', () => {
    expect(advice).toMatchObject({ reason: 'hit' });
    expect(advice.gain).toBeCloseTo(4 + (2 - 1.5) / 1.5 * 2, 1);
    expect(advise([point(0, 0), point(9, 1)])).toMatchObject({ gain: 9, reason: null });
    expect(advise([point(0, 9)])).toMatchObject({ gain: 0 });
    expect(gainFor(points, -13)).toBeCloseTo(5, 2);
  });

  it('measures around the ceiling, and where it stands', () => {
    expect(gainsFor(before, DEFAULTS)[0]).toBe(0);
    expect(gainsFor({ truePeak: 4 }, DEFAULTS)[0]).toBe(-6); // a song that comes in too loud is turned down
    expect(gainsFor(before, { ...DEFAULTS, gain: 17 }).at(-1)).toBe(17);
    expect(gainsFor({ truePeak: 30 }, DEFAULTS).every((g) => g >= -12)).toBe(true);
    expect(isQuiet({ truePeak: -25 }, DEFAULTS)).toBe(true);
    expect(isQuiet(before, DEFAULTS)).toBe(false);
  });

  it('says one thing at a time', () => {
    expect(say(advice.gain)).toMatchObject({ mark: 'ready', say: 'raised', enough: true });
    expect(say(2)).toMatchObject({ mark: 'quiet', more: 'room', go: 'there' });
    expect(say(7)).toMatchObject({ mark: 'crushed', say: 'crushed', kinds: [['kick', 1]], go: 'back', more: 'noLouder' });
    expect(say(7, { within: [20, 50] })).toMatchObject({ say: 'crushedElsewhere' });
    expect(say(advice.gain, { other: -10 })).toMatchObject({ more: 'otherLouderFine' });
    expect(say(advice.gain, { more: { id: 't1', name: 'Kick', freed: 1.2 } })).toMatchObject({ more: 'channel', go: 'channel' });
    expect(say(advice.gain, { more: { id: 't1', name: 'Kick', freed: 0.6 } }).more).toBeUndefined();
    expect(say(advice.gain, { outside: { next: { type: 'Maximizer', louder: 1 } } })).toMatchObject({ mark: 'watch', say: 'behind', go: 'behindOff' });
    expect(say(advice.gain, { outside: { volume: 3 } })).toMatchObject({ mark: 'watch', say: 'fader' });
    expect(say(advice.gain, { outside: { volume: 0.5 } }).mark).toBe('ready'); // still under full scale
    expect(say(advice.gain, { moved: true })).toMatchObject({ mark: 'moved', say: 'moved' });
    expect(say(advice.gain, { plain: true })).toMatchObject({ mark: 'plain', say: 'plainOver' });
    expect(crushed(points[4], hits)).toEqual([['kick', 1], ['snare', 1]]);
  });

  it('cuts a channel at any level and leaves it as loud as it was', () => {
    for (const level of [-0.5, -4, -9.9, -10, -14.3, -21]) {
      const next = { ...DEFAULTS, ...cutTo(DEFAULTS, level) };
      expect(cutAt(next)).toBeCloseTo(level, 1);
      expect(next.gain + next.outputTrim).toBeCloseTo(0, 1);
      expect(topOf(next)).toBeCloseTo(level, 1);
    }
    const loud = { ...ENGINE, gain: 5, ceiling: -7 }, moved = { ...loud, ...cutTo(loud, -16) }; // an older one that also turns up keeps doing so
    expect(cutAt(moved)).toBeCloseTo(-16, 1);
    expect(moved.gain + moved.outputTrim).toBeCloseTo(5, 1);
    const peaks = [-12, -12, -11, -13, -12, -12, -11, -4], out = stickingOut(peaks);
    expect(out.top).toBe(-4);
    expect(stickingOut([-12, -12, -11, -12, -12])).toBeNull();
    const levels = levelsFor({ peak: -4 }, peaks, DEFAULTS);
    expect(levels.every((v, i) => !i || v < levels[i - 1])).toBe(true);
    const notes = (level, more) => judge({ notes: true, settings: { ...DEFAULTS, ...cutTo(DEFAULTS, level) }, point: points[0], before, advice: out, hits, peaks, ...more });
    expect(notes(out.level)).toMatchObject({ mark: 'ready', say: 'notesReady', count: 1 });
    expect(notes(-3)).toMatchObject({ mark: 'little', say: 'notesNone' });
    expect(notes(-14)).toMatchObject({ mark: 'crushed', count: 8 });
  });

  it('compares equally loud, both turned down when the clean song would not fit', () => {
    expect(evenly({ point: { loudness: -12 }, before: { loudness: -17, peak: -1 } })).toEqual({ gain: 5, trim: -5.1 });
    expect(evenly({ point: { loudness: -17 }, before: { loudness: -17, peak: -9 } }).trim).toBeCloseTo(0);
    expect(evenly({ notes: true, point: { loudness: -20 }, before: { loudness: -19, peak: -1 } })).toMatchObject({ gain: -1 });
  });

  it('tells an older sound from a new one, and a new tone from a new place', () => {
    expect(isOlder({ ...DEFAULTS, gain: 9, attack: 4, release: 300 })).toBe(false);
    expect(isOlder({ ...DEFAULTS, hold: 0 })).toBe(true);
    expect(isOlder({ ...DEFAULTS, mode: 2 })).toBe(true);
    expect(isOlder({ gain: 3 })).toBe(true); // nothing said: as the engine plays it
    expect(toneOf({ ...DEFAULTS, gain: 5 })).toBe(toneOf(DEFAULTS));
    expect(toneOf({ ...DEFAULTS, ceiling: -2 })).not.toBe(toneOf(DEFAULTS));
    expect(toneOf({ ...DEFAULTS, ceiling: -9 }, true)).toBe(toneOf(DEFAULTS, true));
  });

  it('finds the two bars that lose most', () => {
    const p = { lost: Float32Array.of(0, 0, 3, 2, 0), cut: new Float32Array(8) };
    expect(hardestBars(p, [0, 1000, 2100, 3100, 4100].map((at) => ({ at, kind: 'kick' })), [0, 1000, 2000, 3000, 4000, 5000])).toBe(2);
    expect(hardestBars({ lost: Float32Array.of(1), cut: new Float32Array(8) }, [{ at: 0, kind: 'kick' }], [0, 1000])).toBe(0);
  });
});
