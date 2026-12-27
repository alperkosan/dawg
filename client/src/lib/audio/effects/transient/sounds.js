/**
 * Which sounds play into a Transient, and when: read from the notes, so a snare that is set by itself is a snare wherever it is hit.
 *
 * What a project keeps is `settings.sounds`: { [id]: { attack dB, tail ms, ring 0..1 } }, only for sounds that were set by themselves.
 * A sound without an entry follows the settings of the whole channel, and so does whatever plays here without a note.
 *
 * The id is the instrument and, in a kit, the recording on the pad. So it moves with a pad that is moved, is there again when a
 * pad that was deleted comes back, and never lands on another sound that was put on the same key.
 */
import { padAt } from '../../instruments/sample/pads.js';
import { toMidi } from '../../noteExpression.js';
import { patternSteps } from '@/lib/automation/automationValues';
import { notesOf, playersOf } from '../bugu/song.js';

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

/** Everything with notes that plays into this channel: [{ id, name, instrument, pad, ends }]. Pads with one recording are one sound. */
export function soundsIn(song, trackId) {
  const found = new Map();
  for (const instrument of playersOf(trackId, song).channels) {
    if (!instrument.pads?.length) { found.set(soundId(instrument), { id: soundId(instrument), name: instrument.name || '', instrument, pad: null, ends: null }); continue; }
    const hit = new Set(song.clips.flatMap((clip) => (song.patterns[clip.patternId]?.data?.[instrument.id] || []).filter((note) => note && !note.isMuted).map((note) => padAt(instrument.pads, toMidi(note.pitch ?? note.note ?? 60)))));
    for (const pad of instrument.pads) {
      const id = soundId(instrument, pad);
      if (hit.has(pad) && !pad.muted && !found.has(id)) found.set(id, { id, name: pad.name || '', instrument, pad, ends: pad.choke ? `${instrument.id}|${pad.choke}` : null });
    }
  }
  return [...found.values()];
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

/** The recording of a sound as it is played: { x: [sides], rate, gain, decay }, or null when it is no recording. */
export async function recordingOf({ instrument, pad }, padSound) {
  const buffer = pad ? await padSound(instrument, pad) : instrument.type === 'sample' && !instrument.multiSamples?.length && !instrument.slices?.length ? instrument.audioBuffer : null;
  if (!buffer?.getChannelData) return null;
  const start = pad ? 0 : Math.floor((instrument.sampleStart || 0) * buffer.length), rate = buffer.sampleRate * 2 ** (((pad || instrument).pitch || 0) / 12), end = Math.min(buffer.length, start + Math.ceil(2 * rate));
  const fades = pad ? pad.decay < 4000 : instrument.envelopeEnabled && !(instrument.sustain > 0) && instrument.decay > 0;
  return { x: Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).slice(start, end)), rate, gain: ((pad || instrument).gain ?? 1) * 0.8, decay: fades ? (pad || instrument).decay / 1000 : Infinity };
}
