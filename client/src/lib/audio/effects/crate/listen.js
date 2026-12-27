/**
 * The sound that arrives at a Crate, before anybody presses play: a few bars of the song, rendered in the background by the
 * same renderer as every export. It tells how loud the channel is, and lets a record be tried while the song stands still.
 * Once, when a record is chosen. What was found stays with the project, so the level never moves while the song plays.
 */
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { patternSteps } from '@/lib/automation/automationValues';
import { mapOfPart } from '@/lib/automation/tempoMap';
import { cut } from '../../keyTracks.js';
import { wholeSong } from '../make-room/live.js';
import { byId, soundOf, sourceOf } from '../make-room/material.js';
import { fitTo } from './level.js';

const LONGEST = 11; // seconds
const timeOf = (note) => Number(note.time ?? note.step ?? note.startTime ?? 0) / 4;

/** How much of the source sounds in a cut clip: its notes, or the beats of a recording. */
function countIn(clip, patterns, source) {
  if (clip.type === 'audio') return source.tracks.has(clip.mixerChannelId || clip.channelId) ? clip.duration * 2 : 0;
  const pattern = patterns[clip.patternId], length = pattern ? patternSteps(pattern) / 4 : 0, from = (clip.patternOffset || 0) / 4;
  let count = 0;
  if (length) for (const player of source.players) for (const note of pattern.data?.[player.id] || []) {
    if (!note || note.isMuted) continue;
    for (let at = timeOf(note) - from; at < clip.duration - 1e-6; at += length) if (at >= -1e-6) count++;
  }
  return count;
}

/** The bars in which the channel plays most: { clips, beats, tempo }, or null when it never plays. `tempo`: their map, null at the tempo of the project. */
export function passageOf(song, source) {
  const { bpm, tempo = null } = song, upTo = (bars) => 4 * Math.max(1, Math.min(4, Math.floor(bars))), usual = upTo((LONGEST * bpm) / 60 / 4), open = (id) => ({ id: 'open', type: 'pattern', patternId: id, startTime: 0, duration: patternSteps(song.patterns[id]) / 4 });
  const lines = [song.clips, ...Object.keys(song.patterns).map((id) => [open(id)])];
  for (const clips of lines) { // the song first; what is only sketched when the channel is nowhere in it
    const map = clips === song.clips ? tempo : null;
    const end = Math.max(0, ...clips.map((clip) => (Number(clip.startTime) || 0) + (Number(clip.duration) || 4)));
    let best = null;
    for (let from = 0; from < end - 1e-6; from += 4) {
      const span = map ? upTo((map.beatAfter(from, LONGEST) - from) / 4) : usual, parts = clips.map((clip) => cut(clip, from, from + span, bpm, map)).filter(Boolean), count = parts.reduce((sum, clip) => sum + countIn(clip, song.patterns, source), 0);
      if (count && count >= (best?.count ?? 0)) best = { count, from, parts, span }; // the later of two, so that it does not begin with a rest
    }
    if (!best) continue;
    const { from, parts } = best, beats = Math.min(best.span, end - from);
    return {
      clips: parts.map((clip, i) => ({ ...clip, id: `crate:${i}`, startTime: clip.startTime - from })), beats,
      tempo: map && mapOfPart(bpm, map.changes(from, from + beats).map((piece) => ({ ...piece, beat: piece.beat - from }))),
    };
  }
  return null;
}

/** Who plays into a track. Into the master: everybody. */
const sourceAt = (song, trackId) => (trackId === 'master'
  ? { tracks: new Set(song.tracks.map((track) => track.id)), players: song.instruments, audio: song.clips.some((clip) => clip.type === 'audio') }
  : sourceOf(song, trackId));

/** The whole song as it reaches the master. */
async function mixOf(song, { clips, beats, tempo }, rate) {
  const { getRenderEngine } = await import('../../RenderEngine.js');
  const { audioBuffer } = await getRenderEngine().renderClipsToAudio(clips, {
    patterns: song.patterns, instruments: byId(song.instruments), mixerTracks: byId(song.tracks), bpm: song.bpm, tempo, sampleRate: rate,
    includeTrackEffects: true, includeMasterEffects: false, tailMode: 'cut', rangeStartBeats: 0, rangeEndBeats: beats,
  });
  return [0, 1].map((side) => audioBuffer.getChannelData(Math.min(side, audioBuffer.numberOfChannels - 1)));
}

/** Does anything play into this channel at all? */
export function plays(at) {
  const song = wholeSong(at), source = sourceAt(song, at[0]);
  return source.players.length > 0 || source.audio;
}

/** { x: [left, right], rate, fit }, or null when there is nothing to hear. `at`: [track, effect]. */
export async function hear(at) {
  const rate = AudioEngineGlobal.get()?.audioContext?.sampleRate;
  if (!rate) return null;
  const song = wholeSong(at), source = sourceAt(song, at[0]);
  if (!source.players.length && !source.audio) return null;
  const passage = passageOf(song, source);
  if (!passage) return null;
  const x = await (at[0] === 'master' ? mixOf(song, passage, rate) : soundOf(song, at[0], at[1], passage, rate, { wide: true })), fit = fitTo(x, rate);
  return fit && { x, rate, fit };
}
