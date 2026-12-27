import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioExportManager, EXPORT_TYPES } from '@/lib/audio/AudioExportManager';
import { AudioProcessor } from '@/lib/audio/AudioProcessor';
import { ceilingOf, truePeakOf } from '@/lib/audio/exportLevel';
import { positionOf, automationPlan } from '@/lib/automation/songAutomation';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useMixerStore } from '@/store/useMixerStore';

const db = (v) => 20 * Math.log10(v), limiter = (settings, more) => ({ id: 'lim', type: 'Limiter', bypass: false, settings: { ceiling: -1, truePeak: 1, ...settings }, ...more }), maximizer = (settings, more) => ({ id: 'max', type: 'Maximizer', bypass: false, settings, ...more });
const clip = (key, points, more) => ({ type: 'automation', id: `${key}${more?.startTime}`, startTime: 4, duration: 8, offset: 0, target: { kind: 'effect', channelId: 'master', effectId: 'lim', key, min: -10, max: 0 }, points: points.map(([time, value]) => ({ time, value: positionOf({ min: -10, max: 0 }, value) })), ...more });

class Sound {
  constructor({ numberOfChannels = 2, length, sampleRate = 44100 }) { Object.assign(this, { numberOfChannels, length, sampleRate, duration: length / sampleRate }); this.sides = Array.from({ length: numberOfChannels }, () => new Float32Array(length)); }
  getChannelData(i) { return this.sides[i]; }
  copyToChannel(x, i) { this.sides[i].set(x); }
}
/** Its peaks lie between the samples: sample peak 0.5, true peak 3 dB above */
const between = (level = 0.5) => { const sound = new Sound({ length: 6000 }); sound.sides.forEach((x) => x.forEach((_, i) => { x[i] = level * Math.SQRT2 * Math.sin((Math.PI / 2) * i + Math.PI / 4); })); return sound; };
const top = (sound) => Math.max(...sound.sides.map((x) => x.reduce((a, v) => Math.max(a, Math.abs(v)), 0)));

beforeEach(() => { vi.stubGlobal('AudioBuffer', Sound); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the ceiling a mix is held under', () => {
  it('is that of the last limiter that is on', () => {
    expect(ceilingOf([])).toBeNull();
    expect(ceilingOf([{ type: 'Compressor', settings: { ceiling: -3 } }, limiter({}, { bypass: true })])).toBeNull();
    expect(db(ceilingOf([limiter({ ceiling: -2 })]).level)).toBeCloseTo(-2, 6);
    expect(ceilingOf([limiter({ truePeak: 0 })]).truePeak).toBe(false);
    expect(db(ceilingOf([limiter({}), maximizer({ ceiling: -0.3 }), { type: 'MultiBandEQ', settings: {} }]).level)).toBeCloseTo(-0.3, 6);
    expect(db(ceilingOf([limiter({}), maximizer({ ceiling: -0.3 }, { bypass: true })]).level)).toBeCloseTo(-1, 6);
    expect(ceilingOf([maximizer({})])).toMatchObject({ truePeak: true });
    expect(db(ceilingOf([maximizer({})]).level)).toBeCloseTo(-0.5, 6);
  });

  it('counts what lifts it afterwards, and ends at full scale', () => {
    expect(db(ceilingOf([limiter({ ceiling: -6, outputTrim: 2 })]).level)).toBeCloseTo(-4, 6);
    expect(ceilingOf([limiter({ ceiling: -6, autoGain: 1 })]).level).toBe(1);
    expect(ceilingOf([limiter({ ceiling: -1, outputTrim: 5 })]).level).toBe(1);
  });

  it('is the highest the song moves it to', () => {
    const plan = (...clips) => automationPlan(clips);
    const level = (chain, clips) => db(ceilingOf(chain, plan(...clips)).level);
    expect(level([limiter({ ceiling: -5 })], [clip('ceiling', [[0, -6], [4, -2], [8, -8]])])).toBeCloseTo(-2, 4);
    expect(level([limiter({ ceiling: -1 })], [clip('ceiling', [[0, -6], [8, -8]])])).toBeCloseTo(-1, 4); // as it was set until the clip begins
    expect(level([limiter({ ceiling: -1 })], [clip('ceiling', [[0, -6], [8, -8]], { startTime: 0 })])).toBeCloseTo(-6, 4);
    expect(level([limiter({ ceiling: -5 })], [clip('ceiling', [[0, -6], [8, -2]], { startTime: 0, duration: 4 })])).toBeCloseTo(-4, 2); // only what is inside the clip
    expect(level([limiter({ ceiling: -5 })], [clip('gain', [[0, 0]])])).toBeCloseTo(-5, 4);
  });

  it('measures what lies between the samples as the window of the Limiter does', async () => {
    delete globalThis.registerProcessor;
    const { truePeak } = await import('../../public/worklets/limiter/measure.js'), { sides } = between();
    const noise = [0, 1].map((c) => Float32Array.from({ length: 200000 }, (_, i) => Math.sin(i * i * 0.001 + c) * Math.sin(i / 700)));
    expect(db(await truePeakOf(sides))).toBeCloseTo(-3.01, 1);
    expect(db(await truePeakOf(noise))).toBeCloseTo(truePeak(noise), 6);
    expect(await truePeakOf([new Float32Array(100)])).toBe(0);
  });
});

describe('a file', () => {
  it('keeps the ceiling, and without one is what it always was', async () => {
    const p = new AudioProcessor(), sound = between();
    const plain = await p.processAudio(sound, { normalize: true }), none = await p.processAudio(sound, { normalize: true, ceiling: null });
    expect(top(plain)).toBe(1);
    expect(none.sides).toEqual(plain.sides);
    const held = await p.processAudio(sound, { normalize: true, ceiling: { level: 10 ** (-1 / 20), truePeak: true } });
    expect(db(await truePeakOf(held.sides))).toBeCloseTo(-1, 3);
    expect(db(top(await p.processAudio(sound, { normalize: true, ceiling: { level: 0.5, truePeak: false } })))).toBeCloseTo(-6.02, 2);
    expect(top(await p.processAudio(sound, { ceiling: { level: 0.1, truePeak: true } }))).toBeCloseTo(0.5, 5); // not asked for
  });

  it('asks the same rule on every way a whole mix leaves, and on no other', async () => {
    const stores = [[useMixerStore, useMixerStore.getState()], [useArrangementStore, useArrangementStore.getState()]];
    useMixerStore.setState({ mixerTracks: [{ id: 'master', insertEffects: [limiter({ ceiling: -3 })] }, { id: 't', insertEffects: [limiter({ ceiling: -9 })] }] });
    useArrangementStore.setState({ patterns: { a: { id: 'a', name: 'A', data: { k: [{ time: 0 }] } } }, activePatternId: 'a', arrangementTracks: [], arrangementClips: [{ id: 'c', type: 'pattern', patternId: 'a', startTime: 0, duration: 4 }, clip('ceiling', [[0, -5], [8, -2]])] });
    const m = new AudioExportManager(), files = [];
    m.renderSong = async () => between();
    m.renderEngine = { renderPattern: async () => ({ audioBuffer: between() }) };
    m._preparePatternSnapshot = async (patternData) => ({ patternData });
    m._groupInstrumentsByStems = async (data) => ({ drums: Object.keys(data) });
    m._getInstrumentName = async () => 'k';
    m._convertToFormat = async (sound) => { files.push(sound); return new Blob([]); };
    m.fileManager = { saveAudioFile: async () => ({}) };
    m.audioProcessor.audioBufferToWav = async (sound) => { files.push(sound); return new Blob([]); };
    const quality = { sampleRate: 44100 }, level = async () => db(await truePeakOf(files.pop().sides));
    await m.exportSong();
    expect(await level()).toBeCloseTo(-2, 2); // where the song moves it
    await m.exportArrangement(null, { quality });
    expect(await level()).toBeCloseTo(-2, 2);
    await m.exportPattern('a', { quality });
    expect(await level()).toBeCloseTo(-3, 2); // a pattern by itself is not moved
    await m.exportChannels(['master'], { quality });
    expect(await level()).toBeCloseTo(-3, 2);
    for (const type of [EXPORT_TYPES.CHANNELS, EXPORT_TYPES.STEMS]) { await m.exportPattern('a', { quality, type }); expect(top(files.pop())).toBe(1); }
    await m.exportChannels(['t'], { quality });
    expect(top(files.pop())).toBe(1);
    await m.exportArrangement(null, { quality, includeEffects: false });
    expect(top(files.pop())).toBe(1);
    await m.exportArrangement(null, { quality, normalize: false });
    expect(top(files.pop())).toBeCloseTo(0.5, 5);
    const [frozen] = await m.freezePattern('a', { quality });
    expect(top(frozen.buffer)).toBeCloseTo(0.5, 5);
    stores.forEach(([store, state]) => store.setState(state, true));
  });
});
