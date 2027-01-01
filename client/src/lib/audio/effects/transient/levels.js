/**
 * How loud every sound of a channel is over time where it arrives at the Transient: what tells one from the other where they ring
 * together (see public/worklets/transient/shaper.js). The window and the running effect ask here, so both say the same.
 *
 * A sound that comes straight from its recording is read from it. With effects or faders in front, and for anything that is no
 * recording, every sound is struck once and rendered on its way here, all of them in one go.
 */
import { TempoMap } from '@/lib/automation/tempoMap';
import { toMidi } from '../../noteExpression.js';
import { hasRackLevel, rackLevelOf } from '../../rackLevel.js';
import { sign } from '../bugu/raw.js';
import { notesOf } from '../bugu/song.js';
import { RATE, partFor } from '../limiter/listen.js';
import { padSound } from '../make-room/kicks.js';
import { openWorkshop } from '../workshop.js';
import { recordingOf } from './sounds.js';

export const workshop = openWorkshop('/worklets/transient/transient.worker.js');
const APART = 2.6; // seconds between two sounds in one render
const LENGTH = 2.2; // of which so many are read
const KEEP = 64;
const heard = new Map(); // sound and its way here -> levels

const keep = (name, levels) => { heard.delete(name); heard.set(name, levels); while (heard.size > KEEP) heard.delete(heard.keys().next().value); return levels; };
const faders = (track) => [track?.gain ?? 1, track?.volume, track?.pan, track?.mono];
/** Does it get here as its recording is? */
const isStraight = ({ instrument, pad }, chain, trackId) => !hasRackLevel(instrument) && (instrument.mixerTrackId || 'master') === trackId && !chain.length && (pad || (instrument.type === 'sample' && !instrument.multiSamples?.length && !instrument.slices?.length && !instrument.back));

/** A usual note of a sound: the middle one of all it plays */
function usual({ patterns }, { instrument, pad }) {
  const notes = Object.values(patterns).flatMap((pattern) => (pattern.data?.[instrument.id] ? notesOf(pattern, [instrument.id]) : [])).sort((a, b) => a.m - b.m), note = notes[notes.length >> 1];
  return { pitch: pad ? pad.note : note?.m ?? 60, steps: Math.max(1, (note?.d ?? 0.25) * 4) };
}

/**
 * @param song { clips, patterns, instruments, tracks, bpm } as the studio or a render has it
 * @returns one of { step, bands, tops, starts } per sound, null where nothing could be heard
 */
export async function levelsFor(song, [trackId, effectId], sounds) {
  if (!sounds.length) return [];
  const tracks = Array.isArray(song.tracks) ? Object.fromEntries(song.tracks.map((t) => [t.id, t])) : song.tracks, whole = { ...song, tracks, instruments: Array.isArray(song.instruments) ? song.instruments : Object.values(song.instruments), plan: new Map(), map: new TempoMap(song.bpm), line: 'levels' };
  const chain = (tracks[trackId]?.insertEffects || []).slice(0, Math.max(0, (tracks[trackId]?.insertEffects || []).findIndex((fx) => fx.id === effectId))).filter((fx) => !fx.bypass);
  // Everything on the way here, but not the notes: they move all the time
  const way = sign(JSON.stringify([RATE, song.bpm, trackId, chain.map((fx) => [fx.type, fx.settings]), Object.values(tracks).filter((t) => t.id !== trackId).map((t) => [t.id, t.output, ...faders(t), (t.insertEffects || []).filter((fx) => !fx.bypass).map((fx) => [fx.type, fx.settings])])]));
  const nameOf = (sound) => {
    const { instrument: i, pad } = sound, voice = pad ? [pad.sound, pad.pitch, pad.gain, pad.decay, pad.pan] : [i.id, i.url, i.sampleStart, i.sampleEnd, i.pitch, i.gain, i.envelopeEnabled, i.attack, i.decay, i.sustain, i.audioBuffer?.length, i.preset, i.multiSamples?.length], straight = isStraight(sound, chain, trackId);
    return sign(JSON.stringify([voice, ...Object.values(rackLevelOf(i)), straight ? RATE : [way, i.mixerTrackId, usual(song, sound)]]));
  };
  const names = sounds.map(nameOf), missing = sounds.filter((_, i) => !heard.has(names[i])), put = (sound, levels) => keep(names[sounds.indexOf(sound)], levels);
  const straight = [], struck = [];
  for (const sound of missing) (isStraight(sound, chain, trackId) ? straight : struck).push(sound);
  await Promise.all(straight.map(async (sound) => {
    const recording = await recordingOf(sound, padSound);
    if (recording) put(sound, (await workshop.run('levels', { sounds: [recording] }))[0]); else struck.push(sound);
  }));
  if (struck.length) {
    const beats = Math.ceil((APART * song.bpm) / 60), data = {};
    struck.forEach((sound, i) => { const { pitch, steps } = usual(song, sound); (data[sound.instrument.id] ||= []).push({ id: `strike${i}`, time: i * beats * 4, pitch: toMidi(pitch), velocity: 127, length: Math.min(steps, beats * 4 - 1) }); });
    const length = struck.length * beats * 4, one = { id: 'strikes', type: 'pattern', patternId: 'strikes', startTime: 0, duration: length / 4 };
    const part = partFor({ ...whole, clips: [one], patterns: { strikes: { id: 'strikes', data, length } } }, [trackId, effectId]), { getRenderEngine } = await import('../../RenderEngine.js');
    const { audioBuffer } = await getRenderEngine().renderClipsToAudio(part.clips, { ...part.options, around: undefined, sampleRate: RATE, includeTrackEffects: true, includeMasterEffects: false, applyMasterVolume: false, tailMode: 'cut', rangeStartBeats: 0, rangeEndBeats: length / 4 });
    const cut = struck.map((_, i) => { const from = Math.round(((i * beats * 60) / song.bpm) * RATE); return { x: [0, 1].map((c) => audioBuffer.getChannelData(Math.min(c, audioBuffer.numberOfChannels - 1)).slice(from, from + Math.round(LENGTH * RATE))), rate: RATE, gain: 1, decay: Infinity }; });
    (await workshop.run('levels', { sounds: cut })).forEach((levels, i) => put(struck[i], levels.tops.every((v) => v < -120) ? null : levels));
  }
  return names.map((name) => heard.get(name) || null);
}
export const forgetLevels = () => heard.clear();
