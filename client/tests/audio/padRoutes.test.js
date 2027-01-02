import { beforeEach, describe, expect, it, vi } from 'vitest';
import { originalOf } from '@/lib/audio/effects/make-room/settings';
import { MultiSampleInstrument } from '@/lib/audio/instruments/sample/MultiSampleInstrument';
import { channelOfPad, inParts, padChannels, partId, patternInParts, playsInto, withChannel } from '@/lib/audio/padRoutes';
import { MixerService } from '@/lib/core/services/MixerService';
import { LatencyCompensator } from '@/lib/core/utils/LatencyCompensator';
import { padRecordings, DRUM_KITS } from '@/config/drumKits';

const pads = [{ note: 36, name: 'Kick' }, { note: 38, name: 'Snare' }, { note: 42, name: 'Hat', choke: 'hat' }, { note: 46, name: 'Open Hat', choke: 'hat' }];
const kit = (change = (list) => list) => ({ id: 'kit', name: 'Kit', mixerTrackId: 't1', pads: change(pads) });
const note = (pitch, time = 0) => ({ id: `${pitch}-${time}`, pitch, time });
const pitches = (notes) => notes.map(({ pitch }) => pitch);
const all = () => true;

describe('the mixer channel of a pad', () => {
  it('is its own, and none once the channel is gone', () => {
    const own = withChannel(pads, 38, 't2');
    expect(channelOfPad(own, own[1])).toBe('t2');
    expect(channelOfPad(own, own[1], (id) => id !== 't2')).toBe(null);
    expect(channelOfPad(own, own[0])).toBe(null);
    expect(withChannel(own, 38, '')).toEqual(pads);
  });

  it('takes along the pads that end each other', () => {
    const own = withChannel(pads, 46, 't3');
    expect(own.map(({ channel }) => channel)).toEqual([undefined, undefined, 't3', 't3']);
    // also where a project says otherwise
    expect(channelOfPad([{ note: 42, choke: 'hat', channel: 't3' }, { note: 46, choke: 'hat' }], { note: 46, choke: 'hat' })).toBe('t3');
  });

  it('counts for who plays into a channel', () => {
    const own = kit((list) => withChannel(withChannel(list, 38, 't2'), 36, 't1'));
    expect(padChannels(own)).toEqual(['t2']);
    expect([playsInto(own, 't1'), playsInto(own, 't2'), playsInto(own, 't3')]).toEqual([true, true, false]);
    expect(padChannels({ mixerTrackId: 't1' })).toEqual([]);
  });
});

describe('a kit in parts', () => {
  const pattern = { id: 'p', data: { kit: [note(36), note(38, 4), note(42, 2), note(46, 3), note(38, 12)], bass: [note(40)] } };
  const song = (own) => ({ instruments: { kit: own, bass: { id: 'bass', mixerTrackId: 't9' } }, patterns: { p: pattern } });

  it('is the very same song when no pad has a channel, or the channel is gone', () => {
    const plain = song(kit()), lost = song(kit((list) => withChannel(list, 38, 'gone')));
    expect(inParts(plain, all).patterns).toBe(plain.patterns);
    expect(inParts(lost, (id) => id !== 'gone').instruments).toBe(lost.instruments);
  });

  it('puts every note on the channel of its pad, each once', () => {
    const own = song(kit((list) => withChannel(withChannel(list, 38, 't2'), 42, 't3')));
    const { instruments, patterns: { p } } = inParts(own, all);
    expect(pitches(p.data.kit)).toEqual([36]);
    expect(pitches(p.data[partId('kit', 't2')])).toEqual([38, 38]);
    expect(pitches(p.data[partId('kit', 't3')])).toEqual([42, 46]);
    expect(p.data.bass).toBe(pattern.data.bass);
    expect(instruments[partId('kit', 't3')]).toMatchObject({ id: 'kit~t3', mixerTrackId: 't3', name: 'Kit' });
    expect(pattern.data.kit).toHaveLength(5); // the project stays as it is
    const again = inParts({ instruments, patterns: { p } }, all);
    expect(again.patterns.p).toBe(p);
    expect(inParts(own, all).patterns.p).toBe(p); // the same object while nothing changes
  });

  it('works for a pattern that brings its mixer along', () => {
    const own = { ...pattern, instruments: song(kit((list) => withChannel(list, 38, 't2'))).instruments, mixerTracks: { t1: {}, t2: {} } };
    expect(Object.keys(patternInParts(own).data)).toEqual(['kit', 'bass', 'kit~t2']);
    expect(patternInParts({ ...own, mixerTracks: [{ id: 't1' }] }).data).toBe(own.data);
  });

  it('is still known by the name of the kit', () => {
    expect([originalOf('kit~t2'), originalOf('key:kit~t2'), originalOf('own:t2|kit~t2|36'), originalOf('kit')]).toEqual(['kit', 'kit', 'kit', 'kit']);
  });
});

describe('a running kit', () => {
  const param = () => ({ value: 0, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime(v) { this.value = v; }, cancelScheduledValues() {}, cancelAndHoldAtTime() {} });
  const node = () => { const to = new Set(); return { to, gain: param(), frequency: param(), Q: param(), pan: param(), playbackRate: param(), detune: param(), offset: param(), connect(x) { to.add(x); return x; }, disconnect(x) { if (x) to.delete(x); else to.clear(); }, start() {}, stop() {} }; };
  const context = () => ({ currentTime: 0, sampleRate: 48000, createGain: node, createBiquadFilter: node, createStereoPanner: node, createConstantSource: node, createBufferSource: node });
  const insert = (id) => ({ id, input: node(), instruments: new Set(), effects: new Map(), sends: new Map(), connectInstrument(name, output) { this.instruments.add(name); output.connect(this.input); return true; }, disconnectInstrument(name) { this.instruments.delete(name); } });
  let engine, mixer, drum;

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const own = DRUM_KITS[0].pads.map((pad) => ({ ...pad })), multiSamples = padRecordings(own);
    drum = new MultiSampleInstrument({ id: 'kit', name: 'Kit', type: 'sample', multiSamples, pads: own, oneShot: true }, context(), new Map(multiSamples.map((s) => [s.url, { duration: 2, sampleRate: 48000, numberOfChannels: 2 }])));
    await drum.initialize();
    engine = { instruments: new Map([['kit', drum]]) };
    mixer = new MixerService(engine);
    mixer.mixerInserts = new Map(['t1', 't2', 't3'].map((id) => [id, insert(id)]));
    mixer.routeInstrumentToInsert('kit', 't1');
  });
  const names = (id) => [...mixer.mixerInserts.get(id).instruments];
  const put = (pitch, channel) => { drum.updateParameters({ pads: withChannel(drum.data.pads, pitch, channel) }); mixer.routePads('kit'); };
  const wayOf = (pitch, time) => { drum.noteOn(pitch, 100, time); const voice = [...drum.voicePool.voices].find((v) => v.currentNote === pitch && v.startTime === time); return [...voice.gainNode.to]; };

  it('sends a drum to its channel and nowhere else, the others where the kit goes', () => {
    put(38, 't2');
    expect([names('t1'), names('t2')]).toEqual([['kit'], ['kit~t2']]);
    expect(wayOf(38, 0)).toEqual([drum.ways.get('t2').gain]);
    expect(wayOf(36, 0)).toEqual([drum.masterGain]);
  });

  it('turns every way with the dials of the kit', () => {
    put(38, 't2');
    drum.updateParameters({ gain: 0.5 });
    expect(drum.ways.get('t2').gain.gain.value).toBeCloseTo(0.4);
    drum.setMute(true);
    expect(drum.ways.get('t2').gain.gain.value).toBe(0);
  });

  it('comes back when the pad or the channel lets go, and finds the channel again after an undo', () => {
    put(38, 't2');
    const gone = mixer.mixerInserts.get('t2');
    mixer.mixerInserts.delete('t2');
    mixer.routePads();
    expect(drum.ways.size).toBe(0);
    expect(wayOf(38, 1)).toEqual([drum.masterGain]);
    mixer.mixerInserts.set('t2', gone);
    mixer.routePads();
    expect(wayOf(38, 2)).toEqual([drum.ways.get('t2').gain]);
    put(38, null);
    expect([names('t2'), drum.ways.size]).toEqual([[], 0]);
  });

  it('plays a drum earlier whose channel is later, and only that one', () => {
    put(38, 't2');
    const adc = new LatencyCompensator({ currentTime: 0, sampleRate: 48000 }, mixer.mixerInserts);
    engine.instrumentToInsert = mixer.instrumentToInsert;
    adc.timing = { routes: new Map([['t1', 0], ['t2', 480]]) };
    expect([adc.instrumentSeconds(engine, 'kit', 38), adc.instrumentSeconds(engine, 'kit', 36), adc.instrumentSeconds(engine, 'kit')]).toEqual([0.01, 0, 0]);
  });
});
