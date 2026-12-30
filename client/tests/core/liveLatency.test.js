import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NativeTransportSystem } from '@/lib/core/NativeTransportSystem';
import { NativeAudioEngineFacade } from '@/lib/core/NativeAudioEngineFacade';
import { PlaybackFacade } from '@/lib/core/PlaybackFacade';
import { LatencyCompensator } from '@/lib/core/utils/LatencyCompensator';
import { BaseInstrument } from '@/lib/audio/instruments/base/BaseInstrument';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';
import { followTransport, joinSong, leaveSong, setRenderPosition, songTiming } from '@/lib/audio/effects/songTempo';
import { renderOffsets } from '@/lib/audio/mixerRoutes';
import { getAutomationManager } from '@/lib/automation/AutomationManager';
import { AutomationLane } from '@/features/piano_roll_v7/types/AutomationLane';
import { Metronome } from '@/lib/audio/Metronome';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { MIDIRecorder } from '@/lib/midi/MIDIRecorder';
import { TransportController } from '@/lib/core/TransportController';
import { tempoMapOf, tempoTarget } from '@/lib/automation/tempoMap';
import { automationPlan, positionOf } from '@/lib/automation/songAutomation';

let clock, transport, engine, playback, scheduler, pattern, state, tracks, sources, frame, stores, previous;
const rate = 48000;
const param = () => ({ setValueAtTime: vi.fn(), cancelScheduledValues: vi.fn(), minValue: 0, maxValue: 400 });
const note = (time, pitch = 60) => ({ id: String(pitch), pitch, time, length: 0.5 });
const fx = (id, ms, type = 'Compressor') => ({ id, type, settings: { lookahead: ms } });
const channel = (...effects) => ({ input: {}, effects: new Map(effects.map(e => [e.id, e])), gainNode: { gain: param() } });
const inst = id => engine.instruments.get(id);
class Voice extends BaseInstrument {
  noteOn = vi.fn();
  noteOff = vi.fn();
}
const tick = time => {
  clock.currentTime = time;
  frame();
  scheduler.tick();
};
const run = until => {
  while (clock.currentTime < until - 1e-9) tick(Math.min(until, clock.currentTime + 0.025));
};
const times = (mock, index = 2) => mock.mock.calls.map(args => Math.round(args[index] * 1000));
const starts = () => sources.filter(s => !s.stop.mock.calls.length).map(s => s.start.mock.calls[0].map(t => Math.round(t * 1000)));
const song = (...audio) => {
  playback.setPlaybackMode('song');
  state.arrangementClips = [{ id: 'p1', type: 'pattern', patternId: 'p', startTime: 0, duration: 4 },
    ...audio.map((clip, i) => ({ id: 'a' + i, type: 'audio', audioBuffer: { duration: 10 }, duration: 2, ...clip }))];
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', callback => { frame = callback; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  sources = [];
  clock = {
    currentTime: 0, sampleRate: rate, state: 'running',
    createGain: () => ({ gain: param(), connect: vi.fn(), disconnect() {} }),
    createBufferSource() {
      const source = { connect: vi.fn(), start: vi.fn(), stop: vi.fn(), playbackRate: {} };
      sources.push(source);
      return source;
    }
  };
  const latency = EffectFactory.getLatencySamples.bind(EffectFactory);
  vi.spyOn(EffectFactory, 'getLatencySamples').mockImplementation((type, settings, hz) =>
    type === 'FuturePitch' ? 0.093 * hz : latency(type, settings, hz));
  tracks = new Map([
    ['a', channel()], ['b', channel(fx('limit', 10, 'Limiter'))], ['c', channel(fx('pitch', 93, 'FuturePitch'))],
    ['bus', channel(fx('busFx', 4))], ['master', channel(fx('masterFx', 5))]
  ]);
  tracks.get('b').routedBusId = 'bus';
  transport = new NativeTransportSystem(clock);
  followTransport(transport);
  const ids = ['a', 'b', 'c'];
  pattern = { id: 'p', length: 16, data: Object.fromEntries(ids.map(id => [id, [note(0)]])) };
  state = { patterns: { p: pattern }, activePatternId: 'p', arrangementClips: [], arrangementTracks: [] };
  stores = window.__stores;
  window.__stores = { useArrangementStore: { getState: () => state } };
  engine = {
    audioContext: clock, isInitialized: true, transport, mixerInserts: tracks,
    latencyCompensator: new LatencyCompensator(clock, tracks),
    instruments: new Map(ids.map(id => [id, new Voice({ id }, clock)])),
    instrumentToInsert: new Map(ids.map(id => [id, id]))
  };
  previous = AudioEngineGlobal.get();
  AudioEngineGlobal.set(engine);
  playback = engine.playbackFacade = new PlaybackFacade(engine);
  scheduler = playback.getPlaybackService().schedulerAdapter.continuousScheduler;
});
afterEach(() => {
  playback.getPlaybackService().dispose();
  AudioEngineGlobal.set(previous);
  window.__stores = stores;
  getAutomationManager().clearAllLanes();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('starts the song on the same render block as export, preserving relative mixer delays', async () => {
  song();
  inst('a').startSongAt = vi.fn();
  await playback.play(0);
  const origin = inst('a').startSongAt.mock.calls[0][0];
  expect(origin * rate / 128).toBeCloseTo(Math.ceil(0.030 * rate / 128), 8);
  expect(transport._playbackStartTime).toBeCloseTo(origin + 0.098, 8);
  run(0.3);
  for (const [id, delay] of [['a', 0.093], ['b', 0.079], ['c', 0]]) {
    expect(inst(id).noteOn.mock.calls[0][2]).toBeCloseTo(origin + delay, 8);
  }
  playback.pause();
  await playback.resume();
  expect(inst('a').startSongAt).toHaveBeenCalledOnce();
});

it('leaves the pattern clock and unused instruments alone', async () => {
  inst('a').startSongAt = vi.fn();
  await playback.play(0);
  expect(inst('a').startSongAt).not.toHaveBeenCalled();
  playback.stop();
  song();
  delete pattern.data.a;
  await playback.play(0);
  expect(inst('a').startSongAt).not.toHaveBeenCalled();
});

it('hears all routes at 128 ms, with releases and slides relative to the attack', async () => {
  Object.assign(pattern.data.b[0], { slideEnabled: true, slideTargetPitch: 67, slideDuration: 1 });
  await playback.play();
  const calls = EffectFactory.getLatencySamples.mock.calls.length;
  expect(transport._playbackStartTime).toBeCloseTo(0.128);
  run(0.4);
  expect(EffectFactory.getLatencySamples).toHaveBeenCalledTimes(calls);
  expect(['a', 'b', 'c'].map(id => times(inst(id).noteOn))).toEqual([[123], [109], [30]]);
  expect(['a', 'b', 'c'].map(id => times(inst(id).noteOff, 1))).toEqual([[186], [297], [93]]);
  expect(inst('b').noteOn.mock.calls[0][3].slide).toMatchObject({ cents: 700, duration: 0.125 });
});

it('starts a synth 6 ms before a sample, so that both are heard on the beat', async () => {
  tracks.get('c').effects.clear();
  tracks.get('b').effects.clear();
  tracks.get('bus').effects.clear();
  tracks.get('master').effects.clear();
  inst('a').type = 'zenith';
  await playback.play();
  run(0.2);
  expect(times(inst('b').noteOn)[0] - times(inst('a').noteOn)[0]).toBe(6);
});

it('keeps the transport and recording on the heard step, with immediate audition', async () => {
  await playback.play();
  tick(0.09);
  expect(transport.getCurrentStep()).toBe(0);
  const controller = { transport, _interpolation: {} };
  expect(TransportController.prototype._interpolateVisualPosition.call(controller, 0.09)).toBe(0);
  tick(0.253);
  expect(transport.getVisualPosition()).toBeCloseTo(1);
  NativeAudioEngineFacade.prototype.auditionNoteOn.call(engine, 'a', 72);
  expect(inst('a').noteOn.mock.lastCall[2]).toBe(0.253);
  const recorder = new MIDIRecorder(null, null, null, 'a');
  recorder.state.isRecording = true;
  recorder.handleNoteOn = vi.fn();
  recorder.handleMIDIEvent({ type: 'noteOn', note: 72, velocity: 100 });
  expect(recorder.handleNoteOn.mock.lastCall[2]).toBeCloseTo(1);
  playback.stop();
  expect(transport.getCurrentStep()).toBe(0);
});

it('loops the next attack before the audible wrap, without releasing or doubling it at wrap', async () => {
  transport.setLoopPoints(0, 4);
  playback.getPlaybackService().loopSettings.auto = false;
  pattern.data.c.push(note(0.16, 62), note(3.84, 64));
  await playback.play();
  run(1.17);
  expect(times(inst('c').noteOn)).toEqual([30, 50, 510, 530, 550, 1010, 1030, 1050]);
  expect(times(inst('c').noteOff, 1)).toEqual([93, 113, 573, 593, 613, 1073, 1093, 1113]);
  expect(times(inst('a').noteOn)).toEqual([123, 623, 1123]);
});

it('places audio on its channel, including a frozen clip and a mid-clip seek', async () => {
  song({ channelId: 'b' }, { mixerChannelId: 'c', isFrozen: true, patternId: 'p' }, {});
  pattern.data.a.push(note(2, 62));
  await playback.play();
  run(0.14);
  expect(starts()).toEqual([[109, 0, 1000], [30, 0, 1000], [123, 0, 1000]]);
  expect(sources[2].connect.mock.calls[0][0].connect).toHaveBeenCalledWith(tracks.get('master').input);
  await playback.jumpToStep(2);
  run(0.4);
  expect(starts()).toEqual([[234, 250, 750], [155, 250, 750], [248, 250, 750]]);
  expect(times(inst('a').noteOn)).toEqual([123, 248]);
});

it('re-enters audio crossing the left locator, including when a window sees two starts', async () => {
  song({ channelId: 'c' });
  transport.setLoopPoints(2, 4);
  playback.getPlaybackService().loopSettings.auto = false;
  await playback.play(3);
  run(0.5);
  expect(starts().slice(0, 3)).toEqual([[30, 375, 125], [155, 250, 250], [405, 250, 250]]);
});

it('reroutes a running file without replaying it and enters a newly placed clip at its current offset', async () => {
  song({ channelId: 'a' });
  await playback.play();
  run(0.3);
  const [part, file] = state.arrangementClips;
  state.arrangementClips = [part, { ...file, channelId: 'b' }, { ...file, id: 'extra', channelId: 'c' }];
  tick(0.328);
  expect(starts()).toHaveLength(2);
  expect(sources[0].connect.mock.calls[0][0].connect).toHaveBeenLastCalledWith(tracks.get('b').input);
  expect(starts()[1]).toEqual([328, 298, 702]);
});

it('moves queued events once, leaves sounding audio and notes alone and settles a knob', async () => {
  song({ channelId: 'a' }, { channelId: 'a', startTime: 0.5 });
  pattern.data.a[0].length = 4;
  pattern.data.a.push(note(2, 62), note(5, 64));
  tracks.get('c').effects.clear();
  const limiter = tracks.get('b').effects.get('limit');
  limiter.settings.lookahead = 4;
  await playback.play();
  run(0.15);
  tracks.get('bus').effects.get('busFx').bypass = true;
  tick(0.16);
  expect(transport._playbackStartTime).toBeCloseTo(0.043); // a shorter wait can come with the next start
  expect(sources[0].stop).not.toHaveBeenCalled();
  limiter.settings.lookahead = 6;
  tick(0.18);
  limiter.settings.lookahead = 10;
  tick(0.26);
  run(0.45);
  expect(transport._playbackStartTime).toBeCloseTo(0.043);
  run(0.75);
  expect(transport._playbackStartTime).toBeCloseTo(0.045);
  expect(starts().map(s => s[0])).toEqual([38, 288]);
  expect(times(inst('a').noteOn)).toEqual([38, 288, 665]);
  expect(times(inst('a').noteOff, 1)).toContain(538);
});

it('hears it when a Transient goes to its new engine while the song plays: that one is 3.6 ms late', async () => {
  pattern.data.a = [note(0), note(8)];
  const shaper = { id: 'snap', type: 'TransientDesigner', settings: { engine: 0 } };
  tracks.get('a').effects.set('snap', shaper);
  await playback.play();
  run(0.15);
  shaper.settings.engine = 1;
  run(1.2);
  const [first, second] = inst('a').noteOn.mock.calls.map((args) => args[2]);
  expect(second - first).toBeCloseTo(1 - 0.0036, 3);
});

it('uses the delay after each beat effect, mixer fader and instrument automation stage', async () => {
  const knob = param(), onSync = vi.fn();
  const node = { context: clock, workletNode: { parameters: new Map([['bpm', param()], ['depth', knob]]), port: { postMessage: onSync } } };
  joinSong(node, {});
  const b = tracks.get('b');
  b.effects.set('gate', { id: 'gate', type: 'RhythmFX', node });
  b.effectOrder = ['gate', 'limit'];
  const attack = param();
  inst('b').attack = attack;
  pattern.automation = Object.fromEntries(['mixer.b.gain', 'effect.gate.depth', 'instrument.b.attack'].map(key => [key, [{ time: 0, value: 0.5 }]]));
  const lane = new AutomationLane(7);
  lane.addPoint(0, 0);
  lane.addPoint(4, 127);
  getAutomationManager().setLanes('p', 'b', [lane]);
  const write = vi.fn();
  inst('b').automation = { begin: write, write, prepare() {}, rest() {} };
  await playback.play();
  expect(onSync.mock.lastCall[0].time).toBeCloseTo(0.109);
  expect(times(knob.setValueAtTime, 1)).toEqual([109]);
  expect(times(attack.setValueAtTime, 1)).toEqual([109]);
  expect(times(b.gainNode.gain.setValueAtTime, 1)).toEqual([119]);
  run(0.25);
  expect(write.mock.calls.find(([, t]) => Math.abs(t - 0.24) < 1e-6)[0].gain).toBeCloseTo((0.25 - 0.109) / 0.5);
  b.effectOrder.reverse();
  tick(0.275);
  expect(onSync.mock.lastCall[0].time).toBeCloseTo(0.119);
  await playback.jumpToStep(2);
  expect(knob.setValueAtTime.mock.lastCall[1]).toBeCloseTo(0.379);
  expect(attack.setValueAtTime.mock.lastCall[1]).toBeCloseTo(0.369);
  expect(onSync.mock.lastCall[0].time).toBeCloseTo(0.379);
  leaveSong(node);
});

it('accepts offline trim and an ordered chain without changing the renderer', () => {
  const context = {};
  setRenderPosition(context, 120, 4, renderOffsets({
    b: { insertEffects: [fx('limit', 10), fx('gate', 0)], output: 'bus' },
    bus: { effects: [fx('busFx', 4)] }, master: { effects: [fx('masterFx', 5)] }
  }, rate, 0.098 * rate));
  expect(songTiming(context, ['b', 'gate']).sync.time).toBeCloseTo(0.089);
});

it('cues the next cycle at the insert before the listener reaches the loop end', async () => {
  const postMessage = vi.fn();
  const node = { context: clock, workletNode: { parameters: new Map([['bpm', param()]]), port: { postMessage } } };
  joinSong(node, {});
  tracks.get('c').effects.set('gate', { id: 'gate', type: 'HalfTime', node });
  tracks.get('c').effectOrder = ['gate', 'pitch'];
  transport.setLoopPoints(0, 4);
  playback.getPlaybackService().loopSettings.auto = false;
  await playback.play();
  expect(postMessage.mock.lastCall[0].time).toBeCloseTo(0.03);
  clock.currentTime = 0.53;
  vi.advanceTimersByTime(531);
  expect(transport.getCurrentStep()).toBeGreaterThan(3);
  expect(postMessage.mock.lastCall[0].time).toBeCloseTo(0.53);
  leaveSong(node);
});

it('preserves the original attack and release times when every path has zero latency', async () => {
  for (const track of tracks.values()) track.effects.clear();
  song({ channelId: 'b' });
  await playback.play();
  run(0.2);
  for (const id of ['a', 'b', 'c']) {
    expect(inst(id).noteOn.mock.calls[0][2]).toBe(0.03);
    expect(inst(id).noteOff.mock.calls[0][1]).toBe(0.0925);
  }
  expect(starts()).toEqual([[30, 0, 1000]]);
  await playback.jumpToStep(1);
  expect(starts()).toEqual([[215, 125, 875]]);
});

it.each(['b', 'c'])('does not move the song when %s is muted, soloed out or bypassed while playing', async (id) => {
  pattern.data.a.push(note(2, 61), note(4, 62), note(6, 63));
  await playback.play();
  run(0.2);
  tracks.get(id).isMuted = true;
  inst(id).isMuted = true;
  run(0.45);
  tracks.get(id).isMuted = false;
  tracks.get(id).effects.values().next().value.bypass = true;
  run(1.1);
  expect(transport._playbackStartTime).toBeCloseTo(0.128);
  expect(times(inst('a').noteOn)).toEqual([123, 373, 623, 873]);
});

it('preserves 30 ms startup without delays, ignoring empty paths', async () => {
  pattern.data.b = [];
  pattern.data.c = [];
  tracks.get('master').effects.clear();
  pattern.data.a.push(note(1, 62));
  await playback.play();
  expect(transport._playbackStartTime).toBe(0.03);
  run(0.25);
  expect(times(inst('a').noteOn)).toEqual([30, 155]);
  expect(times(inst('a').noteOff, 1)).toEqual([93, 218]);
});

it('aligns the count-in clicks with the first audible beat', () => {
  const start = vi.fn();
  clock.createOscillator = () => ({ frequency: {}, connect() {}, start, stop() {} });
  clock.createGain = () => ({ gain: { ...param(), linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} });
  const click = new Metronome(clock);
  click.start(120);
  vi.advanceTimersByTime(1500);
  expect(times(start, 0)).toEqual([128, 628, 1128, 1628]);
  click.dispose();
});

it('changes tempo during pre-roll and playback without a second first beat', async () => {
  pattern.data.a.push(note(2, 62), note(4, 64));
  await playback.play();
  tick(0.01);
  transport.setBPM(60);
  tick(0.02);
  expect(transport.getCurrentStep()).toBe(0);
  run(0.378);
  expect(transport.getCurrentStep()).toBeCloseTo(1);
  transport.setBPM(120);
  run(0.9);
  expect(times(inst('a').noteOn)).toEqual([123, 498, 748]);
  expect(times(inst('c').noteOn)).toEqual([30]);
});

it('adopts new inserts, instrument routes and bus outputs without re-triggering a held voice', async () => {
  tracks.get('c').effects.clear();
  pattern.data.a = [{ ...note(0), length: 8 }, note(2, 61), note(4, 62), note(6, 63), note(8, 64)];
  await playback.play();
  run(0.1);
  tracks.get('c').effects.set('pitch', fx('pitch', 93, 'FuturePitch'));
  run(0.35);
  engine.instrumentToInsert.set('a', 'b');
  run(0.6);
  tracks.get('b').routedBusId = null;
  run(0.85);
  tracks.get('b').effects.clear();
  run(1.2);
  expect(times(inst('a').noteOn)).toEqual([44, 373, 609, 863, 1123]);
  expect(times(inst('a').noteOff, 1)).toContain(1044);
});

it('covers a 200 ms path with a short configured window, including pause and resume', async () => {
  tracks.get('c').effects.set('extra', fx('extra', 102));
  scheduler.lookaheadTime = 0.06;
  pattern.data.c.push(note(3, 62), note(5, 64));
  await playback.play();
  run(0.48);
  expect(times(inst('c').noteOn)).toEqual([30, 405]);
  playback.pause();
  expect(transport.getCurrentStep()).toBeCloseTo(2);
  await playback.resume();
  run(1.2);
  expect(times(inst('c').noteOn)).toEqual([30, 405, 635, 885]);
});

it('counts the audible frozen file alone and responds to oversampling once it settles', async () => {
  song({ mixerChannelId: 'a', isFrozen: true, patternId: 'p' });
  state.arrangementClips.shift();
  const clipper = { type: 'Clipper', settings: { oversample: 1 } };
  tracks.get('a').effects.set('clipper', clipper);
  await playback.play();
  expect(transport._playbackStartTime).toBeCloseTo(0.035);
  clipper.settings.oversample = 8;
  run(0.2);
  expect(transport._playbackStartTime).toBeCloseTo(0.035);
  run(0.25);
  expect(transport._playbackStartTime).toBeCloseTo(0.035 + 128 / rate, 6);
  expect(starts()).toEqual([[30, 0, 1000]]);
  expect(inst('c').noteOn).not.toHaveBeenCalled();
});

// ---- a song that moves its own tempo

const tempoClip = (startTime, duration, ...points) => {
  const target = tempoTarget(120);
  return { id: 't' + startTime, type: 'automation', startTime, duration, target, points: points.map(([time, bpm]) => ({ time, value: positionOf(target, bpm) })) };
};
const quiet = () => tracks.forEach((track) => track.effects.clear());
const starts1 = (id) => inst(id).noteOn.mock.calls.map((args) => args[2] - transport0);
let transport0;
const playSong = async (...clips) => {
  quiet();
  song();
  pattern.data = { a: [0, 4, 8, 12].map((time) => note(time)) };
  state.arrangementClips = [{ id: 'p1', type: 'pattern', patternId: 'p', startTime: 0, duration: 16 }, ...clips];
  transport.setLoopEnabled(false);
  await playback.play();
  transport0 = transport._playbackStartTime;
};

it('plays the notes of a song at the tempo of its curve', async () => {
  const curve = tempoClip(4, 8, [0, 120], [8, 240]);
  await playSong(curve);
  run(8);
  const map = tempoMapOf(automationPlan(state.arrangementClips), 120);
  const heard = starts1('a');
  expect(heard.length).toBe(16);
  heard.forEach((time, beat) => expect(time).toBeCloseTo(map.secondsAt(beat), 3));
  expect(heard[15] - heard[14]).toBeCloseTo(0.25, 3);
  // A sixteenth lasts as long as the tempo of its place
  const lasts = inst('a').noteOff.mock.calls.map((args, i) => args[1] - inst('a').noteOn.mock.calls[i][2]);
  expect(lasts[0]).toBeCloseTo(0.0625, 3);
  expect(lasts[14]).toBeCloseTo(0.03125, 3);
  expect(transport.bpm).toBe(120);
});

it('comes round in a loop with a moving tempo, every time at the same place', async () => {
  const curve = tempoClip(0, 4, [0, 120], [4, 240]);
  await playSong(curve);
  playback.stop();
  inst('a').noteOn.mockClear();
  transport.setLoopPoints(0, 16);
  transport.setLoopEnabled(true);
  playback.getPlaybackService().loopSettings.auto = false;
  await playback.play();
  transport0 = transport._playbackStartTime;
  const from = clock.currentTime;
  run(from + 5);
  const map = tempoMapOf(automationPlan(state.arrangementClips), 120), round = map.secondsAt(4);
  const heard = starts1('a');
  expect(heard.length).toBeGreaterThan(9);
  heard.forEach((time, i) => expect(time).toBeCloseTo(Math.floor(i / 4) * round + map.secondsAt(i % 4), 3));
});

it('stays at the place that is heard when the curve is drawn while the song plays', async () => {
  await playSong();
  run(1);
  const before = transport.getCurrentStep();
  state = { ...state, arrangementClips: [...state.arrangementClips, tempoClip(0, 16, [0, 60], [16, 60])] };
  window.__stores.useArrangementStore.getState = () => state;
  tick(clock.currentTime);
  expect(transport.getCurrentStep()).toBeCloseTo(before, 6);
  tick(clock.currentTime + 0.5);
  expect(transport.getCurrentStep() - before).toBeCloseTo(2, 6);
  // and a pattern played by itself knows nothing of it
  playback.stop();
  playback.setPlaybackMode('pattern');
  await playback.play();
  expect(transport.tempoMap.moves).toBe(false);
});

it('tells a synced effect where the song is, a sixteenth at a time', async () => {
  const bpm = { ...param(), value: 120, maxValue: 999 };
  const node = { parameters: new Map([['bpm', bpm], ['tempoSync', { value: 1 }]]), port: { postMessage: vi.fn() } };
  const effect = { context: clock, workletNode: node };
  joinSong(effect, { tempoSync: 1 });
  await playSong(tempoClip(0, 16, [0, 120], [16, 240]));
  run(4);
  const map = tempoMapOf(automationPlan(state.arrangementClips), 120);
  const told = node.port.postMessage.mock.calls.map(([message]) => message).filter((message) => message.then);
  expect(told.length).toBeGreaterThan(25);
  told.forEach(({ beats, time }) => expect(time - transport0).toBeCloseTo(map.secondsAt(beats), 6));
  expect(new Set(told.map(({ beats }) => beats)).size).toBe(told.length);
  const written = bpm.setValueAtTime.mock.calls.at(-1)[0];
  expect(written).toBeGreaterThan(140);
  leaveSong(effect);
});

it.each(['pattern', 'song'])('primes the first %s beats and crosses UI stalls without losing the loop downbeat', async mode => {
  for (const track of tracks.values()) track.effects.clear();
  pattern.data.a = [0, 1, 2, 3].map(step => note(step));
  if (mode === 'song') song();
  transport.setLoopPoints(0, 4);
  playback.getPlaybackService().loopSettings.auto = false;
  transport.on('position', () => { clock.currentTime += 0.04; });
  transport.on('start', () => { clock.currentTime += 0.044; });
  await playback.play();
  const anchor = transport._playbackStartTime;
  expect(anchor).toBeCloseTo(0.07);
  expect(times(inst('a').noteOn)).toEqual([70, 195]);
  // The clock advances while JS is busy. First the UI starts, then it blocks again at wrap.
  tick(anchor + 0.18);
  run(anchor + 0.334);
  tick(anchor + 0.529);
  run(anchor + 1.4);
  tick(anchor + 1.595);
  run(anchor + 2.32);
  tick(anchor + 2.515);
  run(anchor + 2.6);
  const attacks = times(inst('a').noteOn).filter(t => t <= 2570);
  expect(attacks).toEqual(Array.from({ length: 21 }, (_, i) => 70 + 125 * i));
});

it('plays once on a transport that only accepts the start time, including resume', async () => {
  const start = transport.start.bind(transport);
  transport.start = time => start(time);
  await playback.play();
  expect(times(inst('a').noteOn)).toEqual([123]);
  playback.pause();
  await playback.resume();
  expect(times(inst('a').noteOn)).toEqual([123, 123]);
});

it('recovers a hit just past the planning window, without duplicating a neighbour', async () => {
  for (const track of tracks.values()) track.effects.clear();
  pattern.data.a = [note(2), note(3)];
  await playback.play();
  tick(0.297); // 17 ms late for the attack on the half-open scheduling boundary
  tick(0.327);
  expect(times(inst('a').noteOn)).toEqual([297, 405]);
  expect(times(inst('a').noteOff, 1)).toEqual([360, 468]);
});

it('retains a short overdue gate and its chord, dropping stale repeats and clearing pending notes on stop', () => {
  const service = playback.getSchedulerService();
  const add = (at, pitch) => service.scheduleNote('a', note(at, pitch), at, 0.008);
  add(0.2, 60);
  add(0.47, 61);
  add(0.48, 61);
  add(0.48, 62);
  clock.currentTime = 0.5;
  service._tick();
  expect(inst('a').noteOn.mock.calls.map(call => call[0])).toEqual([61, 62]);
  expect(times(inst('a').noteOn)).toEqual([500, 500]);
  expect(times(inst('a').noteOff, 1)).toEqual([508, 508]);
  add(0.501, 63);
  service.stop();
  service._tick();
  expect(inst('a').noteOn).toHaveBeenCalledTimes(2);
});

it('queues a known tempo curve through a busy frame without delaying its next beat', async () => {
  await playSong(tempoClip(0, 16, [0, 120], [16, 180]));
  const map = tempoMapOf(automationPlan(state.arrangementClips), 120);
  const beat = transport0 + map.secondsAt(3);
  run(beat - 0.16);
  tick(beat + 0.035);
  run(beat + 0.25);
  expect(inst('a').noteOn.mock.calls[3][2]).toBeCloseTo(beat, 5);
});
