import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioExportManager } from '@/lib/audio/AudioExportManager';
import { consolidationService } from '@/lib/audio/ConsolidationService';
import RenderEngine, { getRenderEngine } from '@/lib/audio/RenderEngine';
import { stereoChannels } from '@/lib/audio/mixerRoutes';
import { AutomationStage } from '@/lib/automation/AutomationStage';
import { MixerInsert } from '@/lib/core/MixerInsert';
import { AudioClipScheduler } from '@/lib/core/playback/AudioClipScheduler';
import { useArrangementStore } from '@/store/useArrangementStore';
import { fakeContext } from './fakeAudio';

/** Where a param stands at a moment: the last value before it, or on its way along a line. */
function valueAt(param, time) {
  let value = param.now, from = 0;
  if (param.events.length) for (const [kind, x, t = 0] of param.events) {
    if (typeof x !== 'number' || !['value', 'set', 'line'].includes(kind)) continue;
    if (t <= time) { value = x; from = t; } else { if (kind === 'line') value += ((x - value) * (time - from)) / (t - from); break; }
  }
  return value;
}

/**
 * What comes out of a node while every recording plays a 1 in each of its channels: { channels, l, r }. Mixes channels and pans
 * by the rules of the Web Audio specification: one channel in the centre loses 3 dB, two lose nothing.
 */
function heard(context, node, time = 1) {
  if (node.kind === 'BufferSource') return { channels: node.buffer.numberOfChannels, l: 1, r: 1 };
  const inputs = context.made.filter((from) => from.outputs.has(node)).map((from) => heard(context, from, time));
  let channels = Math.max(1, ...inputs.map((input) => input.channels));
  let l = inputs.reduce((sum, input) => sum + input.l, 0), r = inputs.reduce((sum, input) => sum + input.r, 0);
  if (node.channelCountMode === 'explicit') {
    if (node.channelCount === 1 && channels === 2) l = r = (l + r) / 2;
    channels = node.channelCount;
  }
  if (node.kind === 'Gain') return { channels, l: l * valueAt(node.gain, time), r: r * valueAt(node.gain, time) };
  if (node.kind !== 'StereoPanner') return { channels, l, r };
  const pan = valueAt(node.pan, time), turn = (x) => [Math.cos((x * Math.PI) / 2), Math.sin((x * Math.PI) / 2)];
  if (channels === 1) { const [a, b] = turn((pan + 1) / 2); return { channels: 2, l: l * a, r: r * b }; }
  const [a, b] = turn(pan <= 0 ? pan + 1 : pan);
  return pan <= 0 ? { channels: 2, l: l + r * a, r: r * b } : { channels: 2, l: l * a, r: r + l * b };
}

const RATE = 44100;
const recording = (channels) => ({ numberOfChannels: channels, length: 4 * RATE, duration: 4, sampleRate: RATE });
const track = (id, more) => ({ id, name: id, gain: 1, pan: 0, mono: false, mute: false, output: 'master', insertEffects: [], sends: [], ...more });
const tracks = Object.fromEntries([
  track('master'), track('drums'), track('empty'), track('aside', { pan: 0.5 }), track('narrow', { mono: true }), track('quiet', { gain: 0.5, pan: -0.3 }),
  track('group'), track('member', { output: 'group' }), track('room'), track('sender', { sends: [{ busId: 'room', level: 0.3, preFader: false }] }),
].map((one) => [one.id, one]));
const instruments = Object.fromEntries(['drums', 'aside', 'narrow', 'member'].map((id) => [`player-${id}`, { id: `player-${id}`, type: 'sample', mixerTrackId: id }]));
const clip = (channels, mixerChannelId, more) => ({ id: `clip-${channels}`, type: 'audio', trackId: 't', startTime: 0, duration: 4, audioBuffer: recording(channels), mixerChannelId, ...more });

let pauses, rendered; // the channels are taken apart after a render, so it is listened to while it runs
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  globalThis.OfflineAudioContext = class {
    constructor(channels, length, sampleRate) {
      Object.assign(this, fakeContext(), { length, sampleRate });
      this.destination = this.createGain();
      pauses = [];
    }
    suspend(time) { return { then: (work) => pauses.push([time, work]) }; }
    resume() {}
    async startRendering() {
      rendered = { start: heard(this, this.destination), pauses };
      pauses.forEach(([, work]) => work());
      rendered.later = heard(this, this.destination, 2.5);
      return this.createBuffer(2, this.length, this.sampleRate);
    }
  };
});
afterEach(() => { vi.restoreAllMocks(); useArrangementStore.setState({ _trackChannelMap: new Map() }); });

/** The running studio: every channel with its silent instrument, and the clips started by the real scheduler. */
async function live(clips, arrangementTrack = { volume: 1, pan: 0 }) {
  const context = fakeContext(), inserts = new Map();
  for (const one of [...Object.values(tracks), track('arr-t', { gain: arrangementTrack.volume, pan: arrangementTrack.pan })]) {
    const insert = new MixerInsert(context, one.id);
    await insert.loadState(one);
    inserts.set(one.id, insert);
  }
  for (const [id, insert] of inserts) {
    if (id === 'master') continue;
    insert._playInto(inserts.get(tracks[id]?.output || 'master').input);
    for (const send of tracks[id]?.sends || []) { const gain = context.createGain(); insert.output.connect(gain); gain.connect(inserts.get(send.busId).input); }
  }
  for (const { mixerTrackId } of Object.values(instruments)) new AutomationStage(context).output.connect(inserts.get(mixerTrackId).input);
  const scheduler = new AudioClipScheduler({ audioContext: context, bpm: 120 }, { mixerInserts: inserts });
  for (const one of clips) expect(scheduler.scheduleAudioClipAtTime(one, 0)).toBeTruthy();
  return heard(context, inserts.get('master').output);
}

async function file(clips, options) {
  await new RenderEngine().renderClipsToAudio(clips, {
    bpm: 120, sampleRate: RATE, instruments, mixerTracks: tracks, includeMasterEffects: true, applyMasterVolume: false, rangeStartBeats: 0, ...options,
  });
  return rendered.start;
}

const dB = (a, b) => Math.abs(20 * Math.log10(a / b));
const same = (a, b) => { expect(dB(a.l, b.l)).toBeLessThan(0.1); expect(dB(a.r, b.r)).toBeLessThan(0.1); };
const CENTRE = Math.SQRT1_2;

describe('a recording is as loud in the file as in the studio', () => {
  it.each([
    ['mono', 1, 'a channel with an instrument', 'drums', 1],
    ['mono', 1, 'a channel of its own', 'empty', CENTRE],
    ['mono', 1, 'a bus that channels play through', 'group', 1],
    ['mono', 1, 'a bus that channels send to', 'room', 1],
    ['mono', 1, 'a channel switched to mono', 'narrow', CENTRE],
    ['mono', 1, 'the master', 'master', 1],
    ['mono', 1, 'its arrangement track', null, CENTRE],
    ['stereo', 2, 'a channel with an instrument', 'drums', 1],
    ['stereo', 2, 'a channel of its own', 'empty', 1],
    ['stereo', 2, 'a channel switched to mono', 'narrow', CENTRE],
    ['stereo', 2, 'the master', 'master', 1],
    ['stereo', 2, 'its arrangement track', null, 1],
  ])('%s (%i) in %s', async (_, channels, __, channel, level) => {
    const studio = await live([clip(channels, channel)]);
    expect(studio.l).toBeCloseTo(level, 5); // what is heard today stays
    same(await file([clip(channels, channel)]), studio);
  });

  it.each([[1, 'aside'], [2, 'aside'], [1, 'quiet'], [2, 'quiet']])('%i channel(s) panned in %s', async (channels, channel) => {
    same(await file([clip(channels, channel)]), await live([clip(channels, channel)]));
  });

  it.each([1, 2])('%i channel(s) through the fader and pan of the arrangement track', async (channels) => {
    const moved = { id: 't', volume: 0.5, pan: -0.4 };
    same(await file([clip(channels, null)], { arrangementTracks: [moved] }), await live([clip(channels, null)], moved));
  });

  it.each([1, 2])('%i channel(s) when another channel plays too', async (channels) => {
    const both = [clip(channels, null), clip(2, 'drums', { id: 'other', trackId: 'u' })];
    same(await file(both), await live(both));
  });

  it.each([[1, 'drums'], [1, 'empty'], [1, null], [2, 'aside']])('%i channel(s) in %s without the effects', async (channels, channel) => {
    same(await file([clip(channels, channel)], { includeTrackEffects: false }), await live([clip(channels, channel)]));
  });

  it.each([[1, 'drums'], [1, 'empty'], [1, null], [1, 'aside'], [2, null]])('%i channel(s) in %s after it was turned into audio', async (channels, channel) => {
    const { l, r } = await file([clip(channels, channel)], { includeMasterEffects: false });
    same({ l, r }, await live([clip(channels, channel)]));
  });
});

it('a stereo recording makes the channel louder for a mono one only from where the studio plugs it in', async () => {
  const mono = clip(1, 'empty', { duration: 8 }), stereo = clip(2, 'empty', { startTime: 4, duration: 2 });
  const before = await file([mono, stereo]);
  expect(before.l).toBeCloseTo(CENTRE, 5);
  expect(rendered.later.l).toBeCloseTo(2, 5);
  expect(rendered.pauses.some(([time]) => Math.abs(time - (2 - 0.15)) < 0.01)).toBe(true);
  expect(new Set(rendered.pauses.map(([time]) => Math.ceil((time * RATE) / 128))).size).toBe(rendered.pauses.length); // a block can be paused at only once
});

it('knows which channels are stereo while nothing plays', () => {
  const chain = { a: track('a', { output: 'b' }), b: track('b', { sends: [{ busId: 'c', level: 0, preFader: true }] }), c: track('c'), d: track('d', { sends: [{ busId: 'e', level: 1, preFader: true }] }), e: track('e') };
  expect([...stereoChannels({}, chain)].sort()).toEqual(['b', 'c']);
  expect([...stereoChannels({ x: { mixerTrackId: 'd' } }, chain)].sort()).toEqual(['b', 'c', 'd', 'e']);
});

it('a channel switched to mono is mono in the export of a pattern or a stem', () => {
  const context = fakeContext(), insert = new MixerInsert(context, 'narrow');
  insert.setMono(true);
  expect(AudioExportManager.prototype._serializeInsert.call({ _serializeSends: () => [] }, insert, 'narrow').mono).toBe(true);
});

describe('a clip that was turned into audio earlier', () => {
  const again = async (frozenSource) => {
    const render = vi.spyOn(getRenderEngine(), 'renderClipsToAudio').mockResolvedValue(null);
    await consolidationService.rehydrateFrozenClip({ assetId: 'lost', frozenSource: { originalClips: [clip(1, null)], ...frozenSource } });
    return render.mock.calls.at(-1)[1];
  };
  it('is made again as loud as it was', async () => {
    expect(await again({})).toMatchObject({ olderLevels: true });
    expect(await again({ tracks: [{ id: 't', volume: 0.5, pan: 0 }] })).toMatchObject({ olderLevels: false, arrangementTracks: [{ id: 't', volume: 0.5 }] });
  });
  it.each([['drums', CENTRE], [null, 1]])('in %s', async (channel, level) => {
    expect((await file([clip(1, channel)], { includeMasterEffects: false, olderLevels: true })).l).toBeCloseTo(level, 5);
  });
});
