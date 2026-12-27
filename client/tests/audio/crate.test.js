import { beforeAll, describe, expect, it, vi } from 'vitest';
import { vinylPresets } from '@/config/presets/vinylPresets';
import { CrateEffect } from '@/lib/audio/effects/crate/CrateEffect';
import { CURVES } from '@/lib/audio/effects/crate/curves';
import { CHOICE, DISCS, PARTS, RAW, RAW_DEFAULTS, dustFor, fitted, flip, heardOf, homeOf, pick, resolve, toAge, toPart, toRaw } from '@/lib/audio/effects/crate/discs';
import { fitTo, levelFor } from '@/lib/audio/effects/crate/level';
import { passageOf } from '@/lib/audio/effects/crate/listen';
import { dustElsewhere, startingRecord } from '@/lib/audio/effects/crate/start';

vi.setConfig({ testTimeout: 20000 }); // seconds of sound are computed: next to other work that takes longer

const RATE = 48000;
let Vinyl;
beforeAll(async () => {
  globalThis.sampleRate = RATE;
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  globalThis.registerProcessor = (_name, cls) => { Vinyl = cls; };
  await import('../../public/worklets/effects/vinyl-processor.js');
});
/** Plucked chords, a little wider in the middle of the ear. */
const loop = (level = 0.2, seconds = 4) => [0, 1].map((side) => Float32Array.from({ length: Math.floor((seconds * RATE) / 128) * 128 }, (_, i) => {
  const t = i / RATE, n = Math.floor(t * 2), fall = Math.exp(-4 * (t * 2 - n)), f = [220, 262, 330, 294][n % 4];
  return level * fall * [1, 2, 3, 5, 8, 13].reduce((sum, h) => sum + Math.sin(2 * Math.PI * f * h * t + side * h * 0.4) / h, 0);
}));
const run = (raw, x) => {
  const node = new Vinyl(), params = Object.fromEntries(Vinyl.parameterDescriptors.map((p) => [p.name, [raw[p.name] ?? p.defaultValue]])), out = x.map((c) => new Float32Array(c.length));
  for (let at = 0; at < x[0].length; at += 128) node.process([x.map((c) => c.subarray(at, at + 128))], [out.map((c) => c.subarray(at, at + 128))], params);
  return out;
};
const rawOf = (settings) => Object.fromEntries(RAW.map((key) => [key, settings[key]]));
const chosen = (id, options) => { const settings = { ...RAW_DEFAULTS, ...pick(RAW_DEFAULTS, id, options) }; return settings; };
const with_ = (settings, news) => ({ ...settings, ...news });
const steady = (text) => JSON.parse(JSON.stringify(text));

describe('the records', () => {
  it('has a curve for each, and every setting inside its range at any age', () => {
    expect(Object.keys(CURVES).sort()).toEqual(DISCS.map((d) => d.id).sort());
    for (const disc of DISCS) for (let age = 0; age <= 1; age += 0.05) {
      const { raw } = resolve(with_(chosen(disc.id), { age }));
      for (const p of Vinyl.parameterDescriptors) { expect(raw[p.name]).toBeGreaterThanOrEqual(p.minValue); expect(raw[p.name]).toBeLessThanOrEqual(p.maxValue); }
    }
  });

  it('brings all parts forward with the years, and none ever goes back', () => {
    for (const disc of DISCS) {
      let last = { tone: -1, drift: -1, dust: -1 };
      for (let age = 0; age <= 1.0001; age += 0.02) {
        const { parts } = resolve(with_(chosen(disc.id), { age: Math.min(1, age) }));
        for (const part of Object.keys(PARTS)) expect(parts[part]).toBeGreaterThanOrEqual(last[part] - 1e-6);
        last = parts;
      }
      const own = resolve(chosen(disc.id));
      expect([own.raw.wear, own.raw.dark, own.raw.wow, own.raw.flutter, own.raw.crackle, own.raw.hiss]).toEqual(disc.own.flat());
      expect(own.age).toBe(homeOf(disc));
    }
  });

  it('softens first, then drifts, and lays its dust last', () => {
    const at = (age) => resolve(with_(chosen('loved'), { age })).parts, end = at(1), half = at(0.25);
    expect(half.tone / end.tone).toBeGreaterThan(half.drift / end.drift);
    expect(half.drift / end.drift).toBeGreaterThan(half.dust / end.dust);
  });

  it('is as loud as the sound that was cut on it, for every record and age', () => {
    for (const level of [0.3, 0.04]) {
      const x = loop(level), fit = fitTo(x, RATE);
      for (const disc of DISCS) for (const age of [homeOf(disc), 1]) {
        const settings = chosen(disc.id, { fit }), raw = with_(settings, toAge(settings, age));
        expect(Math.abs(fitTo(run(rawOf(raw), x), RATE).loudness - fit.loudness), `${disc.id} ${age}`).toBeLessThan(0.6);
      }
    }
  });

  it('keeps its dust in proportion to the channel, and clicks under a channel without peaks', () => {
    const usual = dustFor([0.5, 0.4], { loudness: -23, peak: -6.1 });
    expect(usual[0]).toBeCloseTo(0.5, 3);
    expect(usual[1]).toBeCloseTo(0.4, 3);
    const quiet = dustFor([0.5, 0.4], { loudness: -35, peak: -18.1 }), flat = dustFor([0.5, 0.4], { loudness: -35, peak: -26 });
    expect(quiet[0]).toBeLessThan(0.25);
    expect(quiet[1]).toBeLessThan(0.25);
    expect(flat[0]).toBeLessThan(quiet[0]);
    expect(dustFor([0.5, 0.4], null)).toEqual([0.5, 0.4]);
  });
});

describe('choices', () => {
  it('moves one part by hand and keeps it in proportion when the age moves', () => {
    const start = chosen('loved'), moved = with_(start, toPart(start, 'drift', 0.8)), older = with_(moved, toAge(moved, 0.8));
    expect(moved.wow).toBeCloseTo(0.8, 2);
    expect(moved.flutter / moved.wow).toBeCloseTo(start.flutter / start.wow, 2);
    expect([moved.wear, moved.crackle, moved.hiss]).toEqual([start.wear, start.crackle, start.hiss]);
    expect(older.wow).toBeGreaterThan(moved.wow);
    expect(older.wow).toBeLessThan(1);
    const back = with_(older, toAge(older, homeOf(DISCS.find((d) => d.id === 'loved'))));
    expect(back.wow).toBeCloseTo(moved.wow, 3);
  });

  it('takes the dust away and leaves the rest, also with the age and the next record', () => {
    const start = chosen('loved'), clean = with_(start, flip(start, 'dust'));
    expect([clean.crackle, clean.hiss]).toEqual([0, 0]);
    expect([clean.wear, clean.wow, clean.flutter]).toEqual([start.wear, start.wow, start.flutter]);
    const older = with_(clean, toAge(clean, 0.9)), next = with_(older, pick(older, 'market'));
    expect([older.crackle, next.crackle, next.hiss]).toEqual([0, 0, 0]);
    // The one that is nothing but dust brings it back
    expect(with_(next, pick(next, 'dusty')).crackle).toBeGreaterThan(0.3);
    const again = with_(clean, flip(clean, 'dust'));
    expect(rawOf(again)).toEqual(rawOf(start));
  });

  it('gets dull at the end of its way, by a setting of its own', () => {
    const start = chosen('loved');
    expect(with_(start, toPart(start, 'tone', 0.7)).dark).toBe(0);
    const most = with_(start, toPart(start, 'tone', 1));
    expect([most.wear, most.dark]).toEqual([1, 1]);
    expect(DISCS.filter((d) => d.own[0][1] || d.old[0][1]).map((d) => d.id)).toEqual(['sunken']);
  });

  it('sets one setting of the engine and leaves its neighbour alone', () => {
    for (const id of ['loved', 'dusty', 'sunken']) for (const key of Object.values(PARTS).flat()) {
      const start = chosen(id), next = with_(start, toRaw(start, key, 0.63)), others = Object.values(PARTS).flat().filter((k) => k !== key);
      expect(next[key], `${id} ${key}`).toBeCloseTo(0.63, 2);
      for (const other of others) expect(next[other], `${id} ${key} ${other}`).toBeCloseTo(start[other], 2);
    }
  });

  it('opens settings without a record exactly as they are, and moves them from there', () => {
    for (const { id, settings } of vinylPresets) {
      const old = { ...RAW_DEFAULTS, ...settings };
      expect(rawOf(heardOf(settings).raw), id).toEqual(rawOf(old));
      const home = heardOf(settings).age, older = with_(settings, toAge(settings, Math.min(1, home + 0.2))), back = with_(older, toAge(older, home));
      expect(older.from.wear).toBe(old.wear);
      expect(resolve(older).parts.drift).toBeGreaterThanOrEqual(resolve(settings).parts.drift);
      for (const key of RAW) expect(back[key], `${id} ${key}`).toBeCloseTo(old[key], 3);
      expect([older.level, older.dark]).toEqual([0, 0]); // and as loud as it always was
    }
  });

  it('is listened to once: the level and the dust change with a record, never without one', () => {
    const fit = fitTo(loop(0.05), RATE), start = chosen('shellac');
    const news = fitted(start, fit);
    expect(news.level).toBe(levelFor(news, fit));
    expect(news.crackle).toBeLessThan(start.crackle);
    expect(fitted(with_(start, news), steady(fit))).toBeNull();
    expect(fitted({ ...RAW_DEFAULTS }, fit)).toBeNull();
    expect(fitTo([new Float32Array(RATE), new Float32Array(RATE)], RATE)).toBeNull();
  });
});

describe('a new one', () => {
  const track = (id, settings, more) => ({ id, name: id, insertEffects: settings ? [{ id: `${id}-fx`, type: 'Vinyl', settings, ...more }] : [] });

  it('opens with a record, and without dust where the song already has some', () => {
    const alone = startingRecord('a', [track('a'), track('b')]);
    expect(alone.disc).toBe('loved');
    expect(alone.crackle).toBeGreaterThan(0.3);
    expect(alone.off).toBeUndefined();
    for (const id of ['b', 'group', 'master']) {
      const second = startingRecord('a', [track('a'), track(id, { crackle: 0.3 })]);
      expect([second.crackle, second.hiss, second.spared]).toEqual([0, 0, id]);
      expect(second.wear).toBeGreaterThan(0.3);
    }
    expect(dustElsewhere([track('b', { crackle: 0, hiss: 0 }), track('c', { crackle: 1 }, { bypass: true }), track('d', { crackle: 1, wet: 0 })])).toBeNull();
    expect(dustElsewhere([track('old', {})]).id).toBe('old'); // saved with nothing but defaults, which are dusty
  });

  it('keeps nothing but plain values', () => {
    const settings = steady({ ...RAW_DEFAULTS, ...startingRecord('a', [track('a')]) });
    expect(Object.keys(settings).every((key) => RAW.includes(key) || CHOICE.includes(key))).toBe(true);
  });

  it('listens where the channel plays most', () => {
    const note = (time) => ({ time, pitch: 60, length: 1 }), source = { tracks: new Set(['t']), players: [{ id: 'i' }], audio: false };
    const song = { bpm: 120, clips: [{ type: 'pattern', patternId: 'few', startTime: 0, duration: 16 }, { type: 'pattern', patternId: 'many', startTime: 16, duration: 16 }], patterns: { few: { id: 'few', length: 64, data: { i: [note(0)] } }, many: { id: 'many', length: 64, data: { i: [0, 4, 8, 12, 16, 20, 40].map(note) } } } };
    const { clips, beats } = passageOf(song, source);
    expect(clips.map((c) => c.patternId)).toEqual(['many']);
    expect(clips[0].startTime).toBe(0);
    expect(beats).toBe(16);
    expect(passageOf({ ...song, clips: [] }, source).clips[0].patternId).toBe('few');
    expect(passageOf(song, { ...source, players: [{ id: 'nobody' }] })).toBeNull();
  });
});

describe('the running effect', () => {
  const param = () => ({ value: 0, defaultValue: 0, cancelScheduledValues: vi.fn(), setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime(v) { this.value = v; } });
  const start = (settings) => {
    const params = new Map(RAW.map((key) => [key, param()]));
    vi.stubGlobal('AudioWorkletNode', class { constructor() { this.parameters = params; this.port = { postMessage() {} }; } connect() {} disconnect() {} });
    const effect = new CrateEffect({ currentTime: 1, createGain: () => ({ connect() {}, disconnect() {} }) }, 'vinyl', 'vinyl-processor', 'Vinyl', {}, settings, ['t', 'fx']);
    effect.setParametersState(settings);
    vi.unstubAllGlobals();
    return [effect, () => Object.fromEntries([...params].map(([key, p]) => [key, p.value]))];
  };

  it('plays old settings as they are, and another record only for as long as it is tried', async () => {
    const [effect, heard] = start({ wear: 0.28, wow: 0.22 });
    expect([heard().wear, heard().wow, heard().dark, heard().level]).toEqual([0.28, 0.22, 0, 0]);
    const tried = chosen('sun');
    effect.attempt(tried);
    expect(heard().wow).toBe(tried.wow);
    effect.updateParameter('wear', 0.5); // the project moves on meanwhile
    await Promise.resolve();
    expect(heard().wow).toBe(tried.wow);
    effect.attempt(null);
    expect([heard().wear, heard().wow]).toEqual([0.5, 0.22]);
  });

  it('follows the age the song gives it, leaves what the song writes itself, and comes back', () => {
    const settings = chosen('loved'), [effect, heard] = start(settings);
    effect.move({ age: 1 });
    expect(heard().wear).toBeCloseTo(0.75, 3);
    effect.move({ age: 0 }, new Set(['wear']));
    expect(heard().wear).toBeCloseTo(0.75, 3);
    expect(heard().wow).toBe(0);
    effect.move(null);
    expect(rawOf(heard())).toEqual(rawOf(settings));
    expect(effect.values).toEqual(settings);
  });
});
