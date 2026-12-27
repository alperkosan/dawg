/**
 * What the window of a Transient listens to: a stretch of the song as it arrives at the effect, rendered in the background by the
 * renderer of every export, over the same tempo map and with everything in front of it. Not the whole song: enough hits of
 * every sound are enough to say what happens to them.
 */
import { cut } from '../../keyTracks.js';
import { listOf } from '../bugu/song.js';
import { sign } from '../bugu/raw.js';
import { RATE, partFor, songNow } from '../limiter/listen.js';
import { hasRecording, onlyNotes, scoreOf, soundsIn } from './sounds.js';

export { RATE, songNow };
const STRETCH = 12; // seconds that are looked at
const RUN_IN = 2; // before it: the effects in front have to be in the swing
const RING_OUT = 1.2; // after it: the last tail
const BAR = 4;
const ENOUGH = 6; // hits of one sound

const cutTo = (clips, from, to, song) => clips.map((clip) => cut(clip, from, to, song.bpm, song.map.moves ? song.map : null)).filter(Boolean);

/** The channel as the project has it: { part, sounds, score, apart, recording, name }. `older`: settings that treat every hit alike */
export function placeOf(song, at, older) {
  const part = partFor(song, at), known = soundsIn(song, at[0]), recording = hasRecording(song, at[0]), sounds = older && known.length > 1 ? [] : known;
  return { part, sounds, score: scoreOf(song, sounds), apart: sounds.length > 1, recording, name: sign(`${part.name}|${older && known.length > 1}|${sounds.map((s) => s.id)}`) };
}

/** Stretches worth hearing, the best one first: [[from, to]] in beats. Every sound should be hit a few times. */
export function stretches(song, { part, sounds, score }) {
  const { map, beats } = song, last = Math.max(BAR, beats), list = [], recordings = part.clips.filter((clip) => clip.type === 'audio');
  for (let from = 0; from < last - 1e-6; from += BAR) {
    let to = from + BAR;
    while (to < last && map.secondsBetween(from, to + BAR) <= STRETCH) to += BAR;
    const hits = new Array(sounds.length).fill(0);
    for (const note of score) if (note.beat >= from && note.beat < to) hits[note.sound] += 1;
    const sung = recordings.reduce((sum, clip) => { const a = Number(clip.startTime) || 0, b = a + (Number(clip.duration) || BAR); return sum + Math.max(0, Math.min(b, to) - Math.max(a, from)); }, 0);
    const played = sounds.length ? 0 : part.clips.reduce((sum, clip) => { const a = Number(clip.startTime) || 0, b = a + (Number(clip.duration) || BAR); return sum + (clip.type !== 'audio' && b > from && a < to ? 1 : 0); }, 0);
    list.push([from, Math.min(to, last), hits.reduce((sum, n) => sum + Math.min(ENOUGH, n) + 0.01 * n, 0) + sung / BAR + Math.min(4, played)]);
    if (to >= last) break;
  }
  return list.filter(([, , worth]) => worth > 0).sort((a, b) => b[2] - a[2] || a[0] - b[0]);
}

/** Rendered from `from` to `to`, with what leads there and what rings after: { x, start, from, to } in samples; start: beat of the first sample */
async function render(song, part, [from, to]) {
  const start = song.map.beatAfter(from, -Math.min(RUN_IN, song.map.secondsBetween(0, from))), end = song.map.beatAfter(to, RING_OUT), begin = Math.max(0, start);
  const clips = cutTo(part.clips, begin, end, song), length = Math.ceil(song.map.secondsBetween(begin, end) * RATE), at = (beat) => Math.round(song.map.secondsBetween(begin, beat) * RATE);
  if (!clips.length) return { x: [new Float32Array(length), new Float32Array(length)], start: begin, from: at(from), to: at(to) };
  const { getRenderEngine } = await import('../../RenderEngine.js');
  const { audioBuffer, rangeStartBeats } = await getRenderEngine().renderClipsToAudio(clips, { ...part.options, tempo: song.map, sampleRate: RATE, includeTrackEffects: true, includeMasterEffects: part.master, applyMasterVolume: false, tailMode: 'cut', rangeStartBeats: begin, rangeEndBeats: end });
  const late = Math.round(song.map.secondsBetween(begin, rangeStartBeats) * RATE);
  return { x: [0, 1].map((c) => { const y = new Float32Array(length); y.set(audioBuffer.getChannelData(Math.min(c, audioBuffer.numberOfChannels - 1)).subarray(0, length - late), late); return y; }), start: begin, from: at(from), to: at(to) };
}

/** The whole channel as it arrives here */
export const hear = (song, place, stretch) => render(song, place.part, stretch);
/** One of its sounds alone, on the same way */
export const hearSound = (song, { part }, sound, stretch) => {
  const clips = part.clips.filter((clip) => clip.type !== 'audio' && song.patterns[clip.patternId]?.data?.[sound.instrument.id]?.length);
  return render(song, { ...part, clips, options: { ...part.options, patterns: { ...part.options.patterns, ...onlyNotes(Object.fromEntries(clips.map((clip) => [clip.patternId, part.options.patterns[clip.patternId]])), sound) } } }, stretch);
};

/** The song as it comes out of the master, with this effect switched off. `held`: something at the end of it holds its tops anyway */
export function around(song, [trackId, effectId]) {
  const off = (track) => ({ ...track, insertEffects: (track.insertEffects || []).map((fx) => (fx.id === effectId ? { ...fx, bypass: true, settings: {} } : fx)) }), without = { ...song, tracks: { ...song.tracks, [trackId]: off(song.tracks[trackId]) } };
  const { master } = song.tracks, held = (master?.insertEffects || []).some((fx) => !fx.bypass && ['Limiter', 'Maximizer', 'Clipper'].includes(fx.type) && fx.id !== effectId);
  const part = partFor(without, ['master', '']), volume = master?.gain ?? 1;
  return { held, volume, name: held ? 'held' : `${part.name}|${volume}`, hear: (stretch) => render(without, part, stretch) };
}

const HAT = /hat|hi-?hat|shaker|ride|crash|zil|cymbal|perc|ghost/i, BEAT = /kick|snare|clap|bd\b|sd\b|trampet|808|tom|davul|rimshot/i;
/**
 * Hits of the song that the tail of a sound should not run into: kicks and snares, wherever they play. [{ beat, name }].
 * On a channel of its own a sound that is no drum looks out for itself only.
 */
export function marksOf(song, at, { sounds, score }) {
  if (sounds.length === 1 && !(BEAT.test(sounds[0].name) && !HAT.test(sounds[0].name))) return [];
  const list = [], add = (from, names) => from.forEach(({ beat, sound }) => { if (names[sound]) list.push({ beat, name: names[sound] }); });
  const beats = (name) => (BEAT.test(name) && !HAT.test(name) ? name : null);
  add(score, sounds.map(({ name }) => beats(name)));
  if (at[0] !== 'master') for (const track of Object.values(song.tracks)) {
    if (track.id === 'master' || track.id === at[0] || track.mute) continue;
    const own = soundsIn({ ...song, tracks: { [track.id]: { ...track, sends: [] } }, instruments: listOf(song.instruments).filter((i) => i.mixerTrackId === track.id && !sounds.some((s) => s.instrument.id === i.id)) }, track.id), names = own.map(({ name }) => beats(name) || (beats(track.name || '') && own.length === 1 ? track.name : null));
    if (names.some(Boolean)) add(scoreOf(song, own), names);
  }
  if (!list.length) add(score, sounds.map(({ name }) => name));
  return list.sort((a, b) => a.beat - b.beat).filter((mark, i, all) => !i || mark.beat - all[i - 1].beat > 0.02);
}
/** What the song moves on this effect itself: names of its settings */
export const movedBy = (song, [trackId, effectId]) => new Map([...song.plan.values()].filter(({ target }) => target.kind === 'effect' && target.channelId === trackId && target.effectId === effectId).map((lane) => [lane.target.key, lane]));
