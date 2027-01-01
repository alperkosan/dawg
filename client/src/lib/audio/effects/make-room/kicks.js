/**
 * Which sounds are the kick? The sound decides (public/worklets/make-room/kind.js); a name only where nothing can be heard in
 * advance, or between a kick and an 808 that both ring long.
 *
 * A channel that plays nothing but kicks is listened to as it is. Where a kick shares its channel with other drums, in a kit
 * or next to other samplers, that instrument or pad is listened to by itself (see `partsOf`). A recording of a whole drum loop
 * cannot be taken apart: where nothing better is there, its low part tells when the kick hits.
 */
import { rackGain } from '../../rackLevel.js';
import { padRecordings } from '@/config/drumKits';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { audioAssetManager } from '../../AudioAssetManager.js';
import { SampleLoader } from '../../instruments/loaders/SampleLoader.js';
import { padAt } from '../../instruments/sample/pads.js';
import { toMidi } from '../../noteExpression.js';
import { before, sign } from '../bugu/raw.js';
import { byId, sourceOf, under } from './material.js';
import { kickId, partsOf } from './settings.js';

const NAMED = /kick|\bbd\b|bass ?drum|\bkik\b|vuruş/i;
const LOW = /808|\bsub\b|bass|\bbas\b/i; // names of what a kick makes room in
const DEEP = 52; // MIDI. The middle note of a bass line is not above this
const LISTEN = 0.8; // seconds of a recording that tell what it is
const NEAR = 14; // dB. A second kick further below the first one changes nothing in the bass
const LOOP = 12; // seconds of a loop
const SHORT = 500; // ms. A long sound that is cut this early is a kick

const known = new Map(); // recording -> kind

/** The first moments of a recording, mono. `speed`: how much faster it is played. */
function opening(buffer, start = 0, speed = 1) {
  if (!buffer?.getChannelData) return null;
  const from = Math.floor(start * buffer.length), n = Math.min(buffer.length - from, Math.round(LISTEN * speed * buffer.sampleRate)), x = new Float32Array(Math.max(0, n));
  for (let c = 0; c < buffer.numberOfChannels; c++) { const d = buffer.getChannelData(c); for (let i = 0; i < n; i++) x[i] += d[from + i] / buffer.numberOfChannels; }
  return { x, rate: buffer.sampleRate * speed };
}

/** Is there a kick in what was recorded on this channel? { kick, only, low } */
async function hearLoop(song, trackId, run) {
  const clip = song.clips.find((c) => c.type === 'audio' && !c.isFrozen && (c.mixerChannelId || c.channelId) === trackId), buffer = clip && audioAssetManager.getAsset(clip.assetId ?? clip.sampleId)?.buffer;
  if (!buffer?.getChannelData) return { kick: false };
  const id = sign(`loop|${clip.assetId ?? clip.sampleId}|${buffer.length}|${clip.sampleOffset}`);
  if (!known.has(id)) {
    const first = buffer.getChannelData(0), top = first.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    let from = Math.min(buffer.length, Math.round((clip.sampleOffset || 0) * buffer.sampleRate));
    while (from < first.length && Math.abs(first[from]) < 0.05 * top) from++; // a recording of a whole song may begin with rests
    from = Math.max(0, from - 64);
    const n = Math.min(buffer.length - from, LOOP * buffer.sampleRate), x = new Float32Array(n);
    for (let c = 0; c < buffer.numberOfChannels; c++) { const d = buffer.getChannelData(c); for (let i = 0; i < n; i++) x[i] += d[from + i] / buffer.numberOfChannels; }
    const [{ id: _, ...kind }] = await run('loops', { sounds: [{ id, x, ear: under(x, buffer.sampleRate), rate: buffer.sampleRate }] });
    known.set(id, kind);
  }
  return known.get(id);
}

/** The loudest recording of a pad, from the running kit or from its file. */
export async function padSound(kit, pad) {
  const list = (kit.multiSamples?.length ? kit.multiSamples : padRecordings([pad])).filter((s) => s.midiNote === pad.note), loud = Math.max(...list.map((s) => s.velocityRange?.max ?? 127)), url = list.find((s) => (s.velocityRange?.max ?? 127) === loud)?.url;
  const engine = AudioEngineGlobal.get();
  return url ? engine?.instruments?.get(kit.id)?.sampleBuffers?.get?.(url) || SampleLoader.load(url, engine?.audioContext).catch(() => null) : null;
}

/** Everything a channel plays, one by one: instruments, and of a kit the pads that are hit. { instrument, pad, name } */
function voicesOf(song, players, source) {
  return players.flatMap((instrument) => {
    if (!instrument.pads?.length) return [{ instrument, pad: null, name: instrument.name }];
    const hit = new Set(Object.values(song.patterns).flatMap((p) => p.data?.[instrument.id] || []).filter((n) => n && !n.isMuted && source.plays(instrument, n)).map((n) => padAt(instrument.pads, toMidi(n.pitch ?? n.note ?? 60))).filter((pad) => pad && !pad.muted));
    return [...hit].map((pad) => ({ instrument, pad, name: pad.name }));
  });
}

/** Listens to voices: voice => { kick, low }. `run`: the worker. */
async function hearKinds(voices, run) {
  const asked = [], keyOf = ({ instrument: i, pad }) => sign(pad ? `${pad.sound}|${pad.pitch}` : `${i.id}|${i.url}|${i.sampleStart}|${i.audioBuffer?.length}`);
  await Promise.all(voices.map(async (voice) => {
    const { instrument: i, pad } = voice, id = keyOf(voice);
    if (known.has(id) || (!pad && i.multiSamples?.length)) return;
    const shot = pad ? opening(await padSound(i, pad), 0, 2 ** ((pad.pitch || 0) / 12)) : opening(i.audioBuffer, i.sampleStart);
    if (shot && !asked.some((q) => q.id === id)) asked.push({ id, ...shot });
  }));
  if (asked.length) for (const { id, ...kind } of await run('kinds', { sounds: asked })) known.set(id, kind);
  return (voice) => {
    const { instrument: i, pad } = voice, kind = known.get(keyOf(voice)), named = NAMED.test((pad || i).name || ''), short = pad ? pad.decay < SHORT : i.envelopeEnabled && !(i.sustain > 5) && i.decay > 0 && i.decay < SHORT;
    if (!kind || (!pad && i.multiSamples?.length)) return { kick: named, low: -20, kind: null, deep: null };
    return { kind: kind.kind, deep: kind.deep, kick: kind.kind === 'kick' || (kind.kind === 'long' && (named || short)), low: kind.low + 20 * Math.log10(Math.max(1e-3, ((pad || i).gain ?? 1) * (pad ? i.gain ?? 1 : 1) * rackGain(i))) };
  };
}

/** The notes of a voice, as MIDI pitches in order. */
function pitchesOf(song, { instrument, pad }, source) {
  return Object.values(song.patterns).flatMap((p) => p.data?.[instrument.id] || []).filter((n) => n && !n.isMuted && source.plays(instrument, n)).map((n) => toMidi(n.pitch ?? n.note ?? 60)).filter((n) => !pad || padAt(instrument.pads, n) === pad).sort((a, b) => a - b);
}
/** A drum is hit at one pitch. An 808 may sound like a kick, but its notes move. */
function moves(pitches) {
  const times = {};
  pitches.forEach((n) => { times[n] = (times[n] || 0) + 1; });
  return pitches.length > 0 && Math.max(...Object.values(times)) < 0.9 * pitches.length;
}
/** 'kick', another 'drum', or null for whatever could be a bass. */
function drumIn(voice, pitches) {
  const { instrument, pad, name, kick, kind, deep } = voice, label = `${name || ''} ${pad ? '' : instrument.name || ''}`, one = pad || (instrument.type === 'sample' && !instrument.multiSamples?.length && !instrument.slices?.length);
  if (!one || (!pad && moves(pitches)) || (LOW.test(label) && !NAMED.test(label))) return null;
  if (kick) return 'kick';
  return kind === null && deep !== null && deep < -2 ? 'drum' : null;
}
/** How much a channel is like a bass: by its name, its low notes and its sound. Below 2: it is none. */
function bassIn({ track, audio, voices }, pitches) {
  const label = [track.name, ...voices.map((v) => v.instrument.name)].join(' ');
  if (LOW.test(label) && !NAMED.test(label) && (voices.length || audio)) return 3 + Number(voices.some((v, i) => moves(pitches[i])));
  return Math.max(0, ...voices.map((voice, i) => (voice.pad || !pitches[i].length ? 0 : voice.kind === 'long' && !voice.kick ? 2 : voice.instrument.type !== 'sample' || voice.instrument.multiSamples?.length ? 2 * Number(pitches[i][pitches[i].length >> 1] <= DEEP) : 0)));
}

const gainOf = (track) => 20 * Math.log10(Math.max(1e-4, track?.gain ?? 1));

/**
 * Every kick the bass at [track, effect] could make room for: [{ id, name, track, channel, own, kick, mixed, level, … }].
 * kick: is one, by ear or by name. mixed: something else is heard in it too. loop: a recording with a kick in it. own: it plays on the channel of the bass itself.
 * `blocked`: a kick plays there, but effects in front of this one have melted it with the bass. `below`: it comes out of a
 * channel that plays into this one. `drum`: this channel is no bass at all but a 'kick' or another 'drum'; `basses`: the
 * channels that are one, likeliest first: [{ id, name, taken }], taken: it has a Dalgakıran.
 */
export async function candidatesFor(song, [trackId, effectId], run) {
  const bass = sourceOf(song, trackId), channels = [];
  for (const track of song.tracks) {
    if (track.id === 'master' || (bass.tracks.has(track.id) && track.id !== trackId)) continue;
    const source = sourceOf(song, track.id), players = source.players.filter((i) => (i.mixerTrackId || 'master') === track.id), inside = source.tracks.size > 1;
    if (source.players.length || source.audio) channels.push({ track, inside, audio: source.audio, voices: voicesOf(song, players, source) });
  }
  const under = voicesOf(song, bass.players.filter((i) => (i.mixerTrackId || 'master') !== trackId), bass);
  const kindOf = await hearKinds([...channels.flatMap(({ voices }) => voices), ...under], run), found = [];
  let blocked = false, drum = null;
  const basses = channels.map((channel) => {
    const heard = channel.voices.map((voice) => ({ ...voice, ...kindOf(voice) })), source = sourceOf(song, channel.track.id), pitches = heard.map((voice) => pitchesOf(song, voice, source));
    if (channel.track.id !== trackId || channel.inside) return { channel, like: channel.track.id === trackId || channel.inside ? 0 : bassIn({ ...channel, voices: heard }, pitches) };
    const drums = channel.audio ? [null] : heard.map((voice, i) => drumIn(voice, pitches[i]));
    if (drums.length && !drums.includes(null)) drum = drums.every((d) => d === 'kick') ? 'kick' : 'drum';
    return { channel, like: 0 };
  }).filter(({ like }) => like >= 2).sort((a, b) => b.like - a.like).map(({ channel: { track, voices }, like }) => ({ id: track.id, name: track.name || voices[0]?.instrument.name || track.id, taken: (track.insertEffects || []).some((fx) => fx.type === 'MakeRoom'), like }));
  for (const { track, inside, audio, voices } of channels) {
    const own = track.id === trackId, heard = voices.map((voice) => ({ ...voice, ...kindOf(voice) })), kicks = heard.filter((v) => v.kick), channel = track.name || voices[0]?.instrument.name || track.id, base = { track: track.id, channel, own, audio, group: inside };
    const alone = !audio && !inside && heard.length > 0 && kicks.length === heard.length, kit = voices.some((v) => v.pad), named = NAMED.test(track.name || '');
    if (own && (alone || !kicks.length)) continue;
    if (own && before(track, effectId).length) { blocked = true; continue; }
    const one = ({ instrument, pad, name, kick, low }) => ({ ...base, id: kickId(track.id, instrument.id, ...(pad ? [pad.note] : [])), name: pad ? `${instrument.name}: ${name}` : name || channel, instrument: instrument.id, pad: pad?.note ?? null, kick, mixed: false, audio: false, group: false, kit: Boolean(pad), level: low + gainOf(track) });
    if (!alone && kicks.length) found.push(...kicks.map(one));
    else if (!inside && kit && !kicks.length && voices.length > 1) found.push(...heard.map(one)); // a person can say which pad it is
    else {
      const loop = audio && !inside && !own ? await hearLoop(song, track.id, run) : { kick: false }, low = loop.kick && !loop.only && !voices.length;
      found.push({
        ...base, id: low ? `${track.id}|low` : track.id, loop: low, name: kit && voices.length === 1 ? `${voices[0].instrument.name}: ${voices[0].name}` : channel, instrument: alone && voices.length === 1 ? voices[0].instrument.id : null, pad: alone && voices.length === 1 ? voices[0].pad?.note ?? null : null,
        kick: alone || low || (!voices.length && !inside && (named || loop.kick)), mixed: !alone && voices.length + Number(audio) > 1, kit, level: Math.max(-99, loop.low ?? -99, ...kicks.map((k) => k.low)) + gainOf(track),
      });
    }
  }
  return { drum, basses: basses.filter(({ like }) => like >= basses[0].like - 1).slice(0, 4).map(({ id, name, taken }) => ({ id, name, taken })), candidates: found, blocked, below: under.some((voice) => kindOf(voice).kick) };
}

/** The kicks it picks by itself: every one that can be heard alone, but not one that is lost under another. Without any, a loop. */
export function pickKicks(candidates) {
  const clear = candidates.filter((c) => c.kick && !c.mixed && !c.group), single = clear.filter((c) => !c.loop), alone = single.length ? single : clear, top = Math.max(...alone.map((c) => c.level));
  return alone.filter((c) => c.level > top - NEAR).sort((a, b) => b.level - a.level).map((c) => c.id);
}

/**
 * What a person chose, in the words of today: a channel that was chosen as a whole stands for the kicks in it, a kick that has
 * its channel to itself now for that channel, and the other way round.
 */
export function chosenIn(song, candidates, ids) {
  const tracks = byId(song.tracks);
  return [...new Set(ids.flatMap((id) => {
    if (candidates.some((c) => c.id === id)) return [id];
    const { track, instrument, note } = partsOf(id);
    if (instrument !== null) return candidates.filter((c) => c.instrument === instrument && (c.pad ?? null) === note).map((c) => c.id);
    if (!tracks[track]) return [];
    const { tracks: group } = sourceOf(song, track);
    return candidates.filter((c) => c.kick && group.has(c.track)).map((c) => c.id);
  }))];
}
