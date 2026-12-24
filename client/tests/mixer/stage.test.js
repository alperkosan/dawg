import { beforeEach, describe, expect, it } from 'vitest';
import { BANDS, bandFreq, bandGains, centre, createBandMap, eqCurve, fftToBands, freqToT, partsOf, peakOf, sideBySide, sizeOf, takeHold, tToFreq, withDip } from '@/features/mixer/stage/mixAnalysis';
import { findCovered, lostShare, MaskMeter } from '@/features/mixer/stage/masking';
import { bandsOf, capture, restore, setBands, setSpace, spaceBus, spaceOf } from '@/features/mixer/stage/stageActions';
import { useMixerStore } from '@/store/useMixerStore';

const at = (hz, level = 1) => Float32Array.from({ length: BANDS }, (_, i) => level * Math.exp(-((Math.log2(bandFreq(i) / hz) / 0.4) ** 2)));
const sum = (...all) => all[0].map((_, i) => all.reduce((s, x) => s + x[i], 0));

describe('what the stage hears', () => {
  it.each([50, 440, 9000])('puts a %i Hz tone at its own height', (hz) => {
    const bins = 2048;
    const spectrum = new Float32Array(bins).fill(-140);
    spectrum[Math.round(hz / (24000 / bins))] = -10;
    const bands = new Float32Array(BANDS);
    fftToBands(spectrum, createBandMap(bins, 48000), bands);
    expect(Math.abs(Math.log2(tToFreq(centre(bands)) / hz))).toBeLessThan(0.4);
  });

  it('knows silence', () => {
    expect(centre(new Float32Array(BANDS))).toBeNull();
    expect(findCovered([{ id: 'a', size: new Float32Array(BANDS), parts: new Float32Array(BANDS) }], new MaskMeter())).toEqual([]);
  });

  it('draws every sound on one scale: louder is bigger, and turning up is always seen', () => {
    const top = peakOf(at(100));
    const widest = (db) => Math.max(...sizeOf(at(100, 10 ** (db / 10)), top));
    expect(widest(0)).toBeCloseTo(1);
    expect(widest(-12)).toBeCloseTo(0.75);
    expect(widest(-60)).toBe(0);
    expect(widest(9)).toBeGreaterThan(1.1);
  });

  const listen = (frames) => {
    const meter = new MaskMeter();
    for (let i = 0; i < 60; i++) {
      meter.update(frames(i).map(([id, live, pan = 0]) => ({ id, live, pan, power: live.reduce((s, x) => s + x, 0) })), 0.08);
    }
    return meter;
  };
  const cover = (meter, id, hz) => meter.covered(id)[Math.round(freqToT(hz) * BANDS - 0.5)];
  const bass = at(70);
  const kick = at(80, 0.03);
  const none = new Float32Array(BANDS);
  const sound = (id, bands, loudest) => ({ id, size: sizeOf(bands, peakOf(loudest)), parts: partsOf(bands) });

  it('hollows the quiet sound under the loud one, not the other way round', () => {
    const meter = listen(() => [['bass', bass], ['kick', kick]]);
    expect(cover(meter, 'kick', 80)).toBeGreaterThan(0.8);
    expect(cover(meter, 'bass', 70)).toBeLessThan(0.05);
    const size = (x) => sizeOf(x, peakOf(bass));
    const [found] = findCovered([sound('bass', bass, bass), sound('kick', kick, bass)], meter);
    expect(found).toMatchObject({ a: 'kick', b: 'bass' });
    expect(Math.abs(Math.log2(found.freq / 80))).toBeLessThan(0.5);
    expect(lostShare(size(kick), meter.covered('kick'))).toBeGreaterThan(0.6);
  });

  it('names a quiet sound that is gone altogether, though no strong band of it is hit', () => {
    const pad = Float32Array.from({ length: BANDS }, (_, i) => 0.004 / bandFreq(i));
    const wall = Float32Array.from({ length: BANDS }, (_, i) => 1 / bandFreq(i));
    const small = sound('pad', pad, wall);
    const [found] = findCovered([sound('wall', wall, wall), { ...small, size: small.size.map((v) => v * 0.5) }], listen(() => [['wall', wall], ['pad', pad]]));
    expect(found).toMatchObject({ a: 'pad', b: 'wall' });
  });

  it('leaves sounds whole that take turns, stand apart or live elsewhere', () => {
    expect(cover(listen((i) => [['bass', i % 2 ? bass : none], ['kick', i % 2 ? none : kick]]), 'kick', 80)).toBe(0);
    expect(cover(listen(() => [['bass', bass, -1], ['kick', kick, 1]]), 'kick', 80)).toBeLessThan(0.05);
    expect(cover(listen(() => [['bass', bass], ['hat', at(8000, 0.03)]]), 'hat', 8000)).toBe(0);
  });

  it('stands sounds side by side without changing their order', () => {
    const row = sideBySide([0, 0, 4, 0, -4], 1, 5);
    expect(row).toEqual([-1, 0, 4, 1, -4]);
    const crowd = sideBySide(new Array(30).fill(4.9), 1, 5);
    expect(Math.min(...crowd)).toBeGreaterThanOrEqual(-5.001);
    expect(Math.max(...crowd)).toBeLessThanOrEqual(5.001);
    expect(sideBySide([2], 1, 5)).toEqual([2]);
  });

  it('covers upwards more than downwards', () => {
    const middle = at(500);
    expect(cover(listen(() => [['a', middle], ['b', at(1000, 0.01)]]), 'b', 1000)).toBeGreaterThan(cover(listen(() => [['a', middle], ['b', at(250, 0.01)]]), 'b', 250));
  });

  it('keeps quiet about a loss that nobody misses', () => {
    const piano = sum(at(600, 0.1), at(70, 0.0005));
    const meter = listen(() => [['bass', bass], ['piano', piano]]);
    expect(cover(meter, 'piano', 70)).toBeGreaterThan(0.9);
    expect(findCovered([sound('bass', bass, bass), sound('piano', piano, bass)], meter, { threshold: 0.1 })).toEqual([]);
  });

  it('deepens one dip instead of stacking filters, and stops in time', () => {
    let bands = withDip([], 300);
    expect(bands).toHaveLength(1);
    for (let i = 0; i < 5; i++) bands = withDip(bands, 310);
    expect(bands).toHaveLength(1);
    expect(bands[0].gain).toBe(-9);
    bands = withDip(bands, 3000);
    expect(new Set(bands.map((b) => b.id)).size).toBe(2);
  });

  it('lets a hand take the filter that works there, then an idle one, then a new one', () => {
    const bell = (id, frequency, gain) => ({ id, type: 'peaking', frequency, gain, q: 1, active: true });
    expect(takeHold([bell('a', 500, -3), bell('b', 2000, 0)], 520).id).toBe('a');
    const idle = takeHold([bell('a', 500, -3), bell('b', 2000, 0)], 90);
    expect(idle.bands.find((b) => b.id === idle.id)).toMatchObject({ id: 'b', frequency: 90, gain: 0 });
    const fresh = takeHold([bell('a', 500, -3), { id: 'low', type: 'highpass', frequency: 30, gain: 0, active: true }], 5000);
    expect(fresh.bands).toHaveLength(3);
    expect(fresh.bands[2]).toMatchObject({ frequency: 5000, gain: 0 });
  });

  it('knows what an EQ does to each band', () => {
    const gains = bandGains([{ type: 'peaking', frequency: 1000, gain: -9, q: 1, active: true }]);
    expect(gains[Math.round(freqToT(1000) * BANDS - 0.5)]).toBeLessThan(-8);
    expect(Math.abs(gains[0])).toBeLessThan(0.2);
  });

  it('draws the EQ where it acts', () => {
    const curve = eqCurve([{ type: 'peaking', frequency: 1000, gain: 6, q: 1, active: true }, { type: 'peaking', frequency: 100, gain: 9, q: 1, active: false }], new Float32Array(101));
    expect(curve[Math.round(freqToT(1000) * 100)]).toBeCloseTo(6, 0);
    expect(Math.abs(curve[Math.round(freqToT(100) * 100)])).toBeLessThan(0.3);
  });
});

describe('what the stage changes', () => {
  const track = (id) => useMixerStore.getState().mixerTracks.find((t) => t.id === id);
  beforeEach(() => {
    const base = { type: 'track', volume: -3, pan: 0, sends: [], insertEffects: [], color: '#fff', output: 'master' };
    useMixerStore.setState({ mixerTracks: [{ ...base, id: 'master', type: 'master' }, { ...base, id: 'a', name: 'A' }, { ...base, id: 'b', name: 'B' }], activeChannelId: 'a', _effectOperationTimestamps: new Map() });
  });

  it('builds one shared space and keeps the selection', () => {
    setSpace('a', 0.4, 'Space');
    setSpace('b', 0.2, 'Space');
    const { mixerTracks, activeChannelId } = useMixerStore.getState();
    expect(mixerTracks.filter((t) => t.type === 'bus')).toHaveLength(1);
    expect(activeChannelId).toBe('a');
    expect([spaceOf(track('a'), spaceBus()), spaceOf(track('b'), spaceBus())]).toEqual([0.4, 0.2]);
    expect(spaceBus().insertEffects[0].settings.wet).toBe(1);
  });

  it('brings back volume, pan, EQ and space', () => {
    const before = capture();
    useMixerStore.getState().handleMixerParamChange('a', 'volume', 4);
    useMixerStore.getState().handleMixerParamChange('a', 'pan', -0.5);
    setBands('a', [{ id: 'x', type: 'peaking', frequency: 500, gain: -6, q: 1, active: true }]);
    setSpace('a', 0.7, 'Space');
    const after = capture();
    restore(before);
    expect(track('a')).toMatchObject({ volume: -3, pan: 0, sends: [] });
    expect(bandsOf(track('a')).every((b) => b.gain === 0)).toBe(true);
    restore(after);
    expect(track('a')).toMatchObject({ volume: 4, pan: -0.5 });
    expect(bandsOf(track('a'))[0].gain).toBe(-6);
    expect(spaceOf(track('a'), spaceBus())).toBe(0.7);
  });
});
