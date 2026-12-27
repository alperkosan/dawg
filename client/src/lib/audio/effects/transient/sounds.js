/**
 * Which sounds play into a Transient, and when: read from the notes, so a snare that is set by itself is a snare wherever it is hit.
 *
 * What a project keeps is `settings.sounds`: { [id]: { attack dB, tail ms, ring 0..1 } }, only for sounds that were set by themselves.
 * A sound without an entry follows the settings of the whole channel, and so does whatever plays here without a note.
 *
 * The id is the instrument and, in a kit, the recording on the pad. So it moves with a pad that is moved, is there again when a
 * pad that was deleted comes back, and never lands on another sound that was put on the same key.
 */
import { patternSteps } from '@/lib/automation/automationValues';
import { padAt } from '../../instruments/sample/pads.js';
import { playInto } from '../../keyTracks.js';
import { toMidi } from '../../noteExpression.js';
import { listOf, notesOf } from '../bugu/song.js';

export const NONE = { attack: 0, tail: 0, ring: 0 };
const LIMITS = { attack: [-12, 12], tail: [0, 2000], ring: [0, 1] };

/** Plain numbers for the engine, whatever a project holds. Null when no sound is set by itself. */
export function cleanSounds(sounds) {
  if (!sounds || typeof sounds !== 'object' || Array.isArray(sounds)) return null;
  const list = Object.entries(sounds).filter(([, own]) => own && typeof own === 'object').map(([id, own]) => [id, Object.fromEntries(Object.entries(LIMITS).map(([key, [least, most]]) => {
    const value = Number(own[key]);
    return [key, Number.isFinite(value) ? Math.min(most, Math.max(least, value)) : 0];
  }))]);
  return list.length ? Object.fromEntries(list) : null;
}

export const soundId = (instrument, pad = null) => (pad ? `${instrument.id}|${pad.sound || `#${pad.note}`}` : String(instrument.id));

const MOST = 16; // sounds that are told apart: a kit has as many pads
const silent = (item) => Boolean(item?.isMuted ?? item?.muted ?? item?.mute);

/** The channels whose sound arrives at this one, itself included: what plays into a group, and what is sent there */
export function channelsInto(tracks, trackId) {
  const all = Object.fromEntries(listOf(tracks).map((track) => [track.id, track])), into = playInto(all, trackId);
  for (const [id, track] of Object.entries(all)) if (!into.has(id) && id !== 'master' && (track.sends || []).some((send) => send.level > 0 && into.has(send.busId))) playInto(all, id).forEach((from) => into.add(from));
  return new Set([...into].filter((id) => id === trackId || !silent(all[id])));
}

/** Does a recording play into this channel? Nobody knows what is hit in it. */
export function hasRecording({ clips, tracks }, trackId) {
  const into = channelsInto(tracks, trackId);
  return clips.some((clip) => clip.type === 'audio' && !clip.muted && into.has(clip.mixerChannelId || clip.channelId || 'master'));
}

/**
 * Everything with notes that plays into this channel or group: [{ id, name, instrument, pad, ends }]. Pads with one recording are
 * one sound. None on the master, where the whole song arrives, and none where there are too many to tell apart.
 */
export function soundsIn(song, trackId) {
  if (trackId === 'master') return [];
  const into = channelsInto(song.tracks, trackId), found = new Map(), notes = new Map();
  for (const clip of song.clips) if (clip.type !== 'audio' && !clip.muted) for (const [id, list] of Object.entries(song.patterns[clip.patternId]?.data || {})) if (list?.some((note) => note && !note.isMuted)) notes.set(id, [...(notes.get(id) || []), list]);
  for (const instrument of listOf(song.instruments)) {
    if (!into.has(instrument.mixerTrackId || 'master') || silent(instrument) || !notes.has(instrument.id)) continue;
    if (!instrument.pads?.length) { found.set(soundId(instrument), { id: soundId(instrument), name: instrument.name || '', instrument, pad: null, ends: null }); continue; }
    const hit = new Set(notes.get(instrument.id).flatMap((list) => list.filter((note) => note && !note.isMuted).map((note) => padAt(instrument.pads, toMidi(note.pitch ?? note.note ?? 60)))));
    for (const pad of instrument.pads) {
      const id = soundId(instrument, pad);
      if (hit.has(pad) && !pad.muted && !found.has(id)) found.set(id, { id, name: pad.name || '', instrument, pad, ends: pad.choke ? `${instrument.id}|${pad.choke}` : null });
    }
  }
  return found.size > MOST ? [] : [...found.values()];
}

/**
 * The settings of these sounds. A kit that was copied to another channel has another id, but the same recordings: its sounds keep
 * what they were set to, as long as the first kit does not play here too.
 */
export function settingsFor(own, sounds) {
  if (!own) return {};
  const here = new Set(sounds.map(({ instrument }) => String(instrument.id))), out = {};
  for (const { id, pad } of sounds) {
    const other = !own[id] && pad?.sound && Object.keys(own).find((key) => key.endsWith(`|${pad.sound}`) && !here.has(key.slice(0, -pad.sound.length - 1)));
    if (own[id] || other) out[id] = own[id] || own[other];
  }
  return out;
}

const inDb = (factor) => 20 * Math.log10(Math.max(1e-4, factor));

/** Every note of these sounds in the order it is played: [{ beat, sound: its place in the list, louder: dB }] */
export function scoreOf({ clips, patterns }, sounds) {
  const places = new Map(sounds.map(({ id }, i) => [id, i])), players = new Map(sounds.map(({ instrument }) => [instrument.id, instrument])), score = [];
  for (const clip of clips) {
    const pattern = clip.type === 'audio' || clip.muted ? null : patterns[clip.patternId];
    if (!pattern) continue;
    const length = clip.loop ? clip.duration : patternSteps(pattern) / 4, start = Number(clip.startTime) || 0, end = start + (Number(clip.duration) || length), offset = Number(clip.patternOffset || clip.offset || 0) / 4;
    if (!(length > 0)) continue;
    const notes = notesOf(pattern, [...players.keys()]).map(({ t, m, s, id }) => {
      const instrument = players.get(id), pad = instrument.pads?.length ? padAt(instrument.pads, m) : null, sound = places.get(soundId(instrument, pad));
      if (sound === undefined || (instrument.pads?.length && (!pad || pad.muted))) return null;
      return { t, sound, louder: inDb(s) + (pad ? inDb((pad.gain ?? 1) / (sounds[sound].pad.gain || 1)) : 0) };
    }).filter(Boolean);
    for (let from = start - offset; from < end - 1e-6; from += length) for (const { t, sound, louder } of notes) if (from + t >= start - 1e-6 && from + t < end - 1e-6) score.push({ beat: from + t, sound, louder });
  }
  return score.sort((a, b) => a.beat - b.beat || a.sound - b.sound);
}

/** The notes of one sound alone, for a render: the same patterns with nothing else in them */
export function onlyNotes(patterns, { instrument, pad }) {
  return Object.fromEntries(Object.entries(patterns).map(([id, pattern]) => [id, { ...pattern, data: { [instrument.id]: (pattern.data?.[instrument.id] || []).filter((note) => note && (!pad || soundId(instrument, padAt(instrument.pads, toMidi(note.pitch ?? note.note ?? 60)) || {}) === soundId(instrument, pad))) } }]));
}

/** Is it there to be played as notes: a bass, a melody, chords? A synth might be a drum too, but nobody can tell. */
export function isPitched({ clips, patterns }, { instrument, pad }) {
  if (pad) return false;
  if (instrument.type !== 'sample' || instrument.multiSamples?.length || instrument.slices?.length || instrument.back) return true;
  const played = clips.filter((clip) => clip.type !== 'audio' && !clip.muted).flatMap((clip) => patterns[clip.patternId]?.data?.[instrument.id] || []);
  return new Set(played.filter((note) => note && !note.isMuted).map((note) => toMidi(note.pitch ?? note.note ?? 60))).size > 1;
}

/** The recording of a sound as it is played: { x: [sides], rate, gain, decay }, or null when it is no recording. */
export async function recordingOf({ instrument, pad }, padSound) {
  const buffer = pad ? await padSound(instrument, pad) : instrument.type === 'sample' && !instrument.multiSamples?.length && !instrument.slices?.length ? instrument.audioBuffer : null;
  if (!buffer?.getChannelData) return null;
  const start = pad ? 0 : Math.floor((instrument.sampleStart || 0) * buffer.length), rate = buffer.sampleRate * 2 ** (((pad || instrument).pitch || 0) / 12), end = Math.min(buffer.length, start + Math.ceil(2 * rate));
  const fades = pad ? pad.decay < 4000 : instrument.envelopeEnabled && !(instrument.sustain > 0) && instrument.decay > 0;
  return { x: Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).slice(start, end)), rate, gain: ((pad || instrument).gain ?? 1) * 0.8, decay: fades ? (pad || instrument).decay / 1000 : Infinity };
}
