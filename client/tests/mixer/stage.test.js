import { beforeEach, describe, expect, it } from 'vitest';
import { BANDS, bandFreq, centre, createBandMap, eqCurve, fftToBands, findClashes, freqToT, pairKey, tToFreq, whoYields, withDip } from '@/features/mixer/stage/mixAnalysis';
import { bandsOf, capture, restore, setBands, setSpace, spaceBus, spaceOf } from '@/features/mixer/stage/stageActions';
import { useMixerStore } from '@/store/useMixerStore';

const at = (hz, level = 1) => Float32Array.from({ length: BANDS }, (_, i) => level * Math.exp(-((Math.log2(bandFreq(i) / hz) / 0.4) ** 2)));
const sum = (...all) => all[0].map((_, i) => all.reduce((s, x) => s + x[i], 0));
const together = (a, b) => a.map((v, i) => Math.min(v, b[i]));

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
    expect(findClashes([{ id: 'a', pan: 0, mean: new Float32Array(BANDS) }], new Map())).toEqual([]);
  });

  const kick = at(60);
  const bass = sum(at(62), at(400, 0.05));
  const clash = (over = {}, shared = together(kick, bass)) => findClashes(
    [{ id: 'kick', pan: 0, mean: kick, ...over }, { id: 'bass', pan: 0, mean: bass }],
    new Map([[pairKey('kick', 'bass'), shared]]),
  );

  it('finds two sounds in the same band, place and moment', () => {
    const [found] = clash();
    expect(found.score).toBeGreaterThan(0.6);
    expect(Math.abs(Math.log2(found.freq / 60))).toBeLessThan(0.4);
  });
  it('lets them be when they take turns, stand apart or live elsewhere', () => {
    expect(clash({}, together(kick, bass).map((x) => x * 0.05))).toEqual([]);
    expect(clash({ pan: -0.8 })).toEqual([]);
    expect(findClashes([{ id: 'a', pan: 0, mean: kick }, { id: 'b', pan: 0, mean: at(6000) }], new Map([['a|b', together(kick, at(6000))]]))).toEqual([]);
  });

  it('ignores two sounds that meet only once in a while', () => {
    const sounds = [{ id: 'kick', pan: 0, mean: kick }, { id: 'bass', pan: 0, mean: bass }];
    const shared = new Map([[pairKey('kick', 'bass'), together(kick, bass)]]);
    expect(findClashes(sounds, shared, { time: new Map([[pairKey('kick', 'bass'), 0.1]]) })).toEqual([]);
    expect(findClashes(sounds, shared, { time: new Map([[pairKey('kick', 'bass'), 0.6]]) })).toHaveLength(1);
  });

  it('asks the sound that needs the band less to give way', () => {
    const pad = { id: 'pad', mean: sum(at(60, 0.8), at(900)) };
    const [found] = findClashes([{ id: 'kick', pan: 0, mean: kick }, { ...pad, pan: 0 }], new Map([[pairKey('kick', 'pad'), together(kick, pad.mean)]]), { threshold: 0.3 });
    expect(whoYields(found, { id: 'kick', mean: kick }, pad)).toBe('pad');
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
