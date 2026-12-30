import { afterEach, describe, expect, it } from 'vitest';
import { soundOn } from '@/components/plugins/kit/result/sound';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { analyze, setRate } from '../../public/worklets/result/measure.js';

afterEach(() => { useArrangementStore.setState({ arrangementClips: [] }); useInstrumentsStore.setState({ instruments: [] }); });
const play = (...instruments) => useInstrumentsStore.setState({ instruments: instruments.map((i) => ({ mixerTrackId: 'a', ...i })) });
const record = (name) => useArrangementStore.setState({ arrangementClips: [{ id: 'c', type: 'audio', name, mixerChannelId: 'a' }] });
const on = (name = 'Kanal', ...others) => soundOn([{ id: 'a', name }, ...others], 'a');

describe('what plays on the channel of a compressor', () => {
  it('knows a recording and an instrument with notes', () => {
    record('Vokal');
    expect(on()).toBe('sound');
    useArrangementStore.setState({ arrangementClips: [] });
    play({ type: 'zenith', name: 'Pad' });
    expect(on()).toBe('note');
    play({ type: 'sample', name: 'Piyano', multiSamples: [{}] });
    expect(on()).toBe('note');
  });

  it('knows drums by the names of the channel, the recording or the pads', () => {
    record('Kayıt 1');
    expect(on('Davul')).toBe('drums');
    record('Drum loop');
    expect(on()).toBe('drums');
    useArrangementStore.setState({ arrangementClips: [] });
    play({ type: 'sample', name: 'Kit', pads: [{ name: 'Kick' }, { name: 'Snare' }], multiSamples: [{}] });
    expect(on()).toBe('drums');
  });

  it('leaves whatever is not known to the spectrum', () => {
    expect(on()).toBeNull();
    record('Plak döngüsü');
    expect(on()).toBeNull();
    useArrangementStore.setState({ arrangementClips: [] });
    play({ type: 'sample', name: 'Kit', pads: [{}], multiSamples: [{}] });
    expect(on()).toBeNull();
    play({ type: 'sample', name: '808' });
    expect(on()).toBeNull();
    play({ type: 'sample', name: 'Vuruş' });
    expect(on()).toBeNull();
    play({ type: 'zenith', name: 'Pad' });
    expect(on('Kanal', { id: 'b', output: 'a' })).toBeNull();
    expect(soundOn([{ id: 'master' }], 'master')).toBeNull();
  });

  it('calls a kick alone a kick, not a bass', () => {
    setRate(44100);
    const x = new Float32Array(44100 * 2);
    for (let k = 0; k < 4; k++) for (let i = 0; i < 12000; i++) { const t = i / 44100; x[k * 22050 + 500 + i] = 0.6 * Math.exp(-t / 0.08) * Math.sin(2 * Math.PI * (50 * t + 2 * (1 - Math.exp(-t / 0.015)))); }
    const audio = { bpm: 120, channels: [x, x] };
    expect(analyze(x, audio).hits[0].kind).toBe('bass');
    expect(analyze(x, { ...audio, sound: 'drums' }).hits.every((v) => v.kind === 'kick')).toBe(true);
  });

  it('never calls a hit of a recording a drum, and hears the same hits', () => {
    setRate(44100);
    const x = new Float32Array(44100 * 2);
    for (let k = 0; k < 4; k++) for (let i = 0; i < 9000; i++) { const t = i / 44100, e = Math.exp(-t / 0.05); x[k * 22050 + 500 + i] = 0.4 * e * Math.sin(2 * Math.PI * 180 * t) + (k % 2 ? 0.25 * e * (Math.sin(i * i * 0.37)) : 0); }
    const audio = { bpm: 120, channels: [x, x] }, free = analyze(x, audio), told = analyze(x, { ...audio, sound: 'sound' });
    expect(free.hits.some((v) => ['snare', 'kick', 'hat'].includes(v.kind))).toBe(true);
    expect(told.hits.every((v) => v.kind === 'sound')).toBe(true);
    expect(told.main.map((v) => v.t)).toEqual(free.main.map((v) => v.t));
  });
});
