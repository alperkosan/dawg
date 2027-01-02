/** A stretch of the song without the rest of it, as it sounds there: made in seconds where the whole song takes half a minute. */
import { patternSteps } from '@/lib/automation/automationValues';
import { automationPlan, isAutomation } from '@/lib/automation/songAutomation';
import { tempoMapOf } from '@/lib/automation/tempoMap';
import { noteStarts, noteSteps } from '@/lib/utils/clipNotes';
import { cut } from './keyTracks.js';
import { getRenderEngine } from './RenderEngine';

export const RUN_IN = 5; // seconds played before it: what still rings, and what compressors and limiters hold
const LONGEST_RUN_IN = 15; // for a note that is held into it

const startOf = (clip) => Number(clip.startTime) || 0;
const lengthOf = (clip) => Number(clip.duration) || 4;

/** `length` samples of it, in stereo. */
function slice(buffer, skip, length) {
  const out = new AudioBuffer({ numberOfChannels: 2, length, sampleRate: buffer.sampleRate });
  for (const side of [0, 1]) out.copyToChannel(buffer.getChannelData(Math.min(side, buffer.numberOfChannels - 1)).subarray(skip, skip + length), side);
  return out;
}

/** How long the song is, in seconds. */
export function songSeconds({ patterns, activePatternId, arrangementClips = [], arrangementTracks = [] }, bpm) {
  const arranged = arrangementClips.filter((clip) => !isAutomation(clip)), clips = arranged.length ? arranged : openPatternAsClip({ patterns, activePatternId });
  return tempoMapOf(automationPlan(arrangementClips, arrangementTracks), bpm).secondsBetween(0, Math.max(0, ...clips.map((clip) => startOf(clip) + lengthOf(clip))));
}

/**
 * Where the bars of this stretch lie, for measuring it: { bpm, start } as in `lib/listening/grid.js`. In a song that moves its tempo
 * it is right for these bars only.
 */
export function gridOf({ arrangementClips = [], arrangementTracks = [] }, bpm, bar = 1, bars = 1) {
  const map = tempoMapOf(automationPlan(arrangementClips, arrangementTracks), bpm);
  if (!map.moves) return { bpm, start: 0 };
  const from = map.secondsBetween(0, (bar - 1) * 4), long = map.secondsBetween((bar - 1) * 4, (bar - 1 + bars) * 4) / bars;
  return { bpm: 240 / long, start: from - (bar - 1) * long };
}

/** The open pattern of a project that has nothing arranged yet, as a song of its own. */
export function openPatternAsClip({ patterns, activePatternId }) {
  const pattern = patterns[activePatternId];
  return pattern ? [{ id: 'open', type: 'pattern', patternId: activePatternId, startTime: 0, duration: patternSteps(pattern) / 4 }] : [];
}

/** The beat to begin with: notes that are still held at `beat` have to be heard from their own beginning. */
export function beginning(clips, patterns, beat, earliest) {
  let first = beat;
  for (const clip of clips) {
    const pattern = clip.type !== 'audio' && patterns[clip.patternId], start = startOf(clip), end = start + lengthOf(clip);
    if (!pattern || start >= beat || end <= beat) continue;
    for (const notes of Object.values(pattern.data || {})) for (const note of Array.isArray(notes) ? notes : []) {
      if (!note || note.isMuted) continue;
      const at = Number(note.startTime ?? note.time ?? note.step ?? 0), length = noteSteps(note) / 4;
      for (const step of noteStarts(at, patternSteps(pattern), Number(clip.patternOffset || clip.offset || 0), lengthOf(clip) * 4)) {
        const from = start + step / 4;
        if (from < beat && from + length > beat && from >= earliest) first = Math.min(first, from);
      }
    }
  }
  return first;
}

/**
 * @param {object[]} clips what is heard of the song
 * @param {object} song the options of the renderer for all of it
 * @param {[number, number]} part in seconds
 * @returns {Promise<AudioBuffer>} exactly as long as the part
 */
export async function renderPart(clips, song, [from, to]) {
  const { sampleRate, patterns, automation, bpm } = song, map = tempoMapOf(automation, bpm), tempo = map.moves ? map : null;
  const beatAt = (seconds) => map.beatAfter(0, Math.max(0, seconds)), end = beatAt(to);
  const begin = Math.max(0, beginning(clips, patterns, beatAt(from - RUN_IN), beatAt(from - LONGEST_RUN_IN)));
  const between = (list, a, b) => list.map((clip) => cut(clip, a, b, bpm, tempo)).filter(Boolean);
  const played = between(clips, begin, end), length = Math.max(1, Math.round((to - from) * sampleRate));
  if (!played.length) return new AudioBuffer({ numberOfChannels: 2, length, sampleRate });

  const skip = Math.round(from * sampleRate) - Math.round(map.secondsBetween(0, begin) * sampleRate);
  const { audioBuffer } = await getRenderEngine().renderClipsToAudio(played, {
    ...song,
    onChannels: song.onChannels && ((channels) => song.onChannels(new Map([...channels].map(([id, pair]) => [id, pair && pair.map((x) => x.slice(skip, skip + length))])))),
    // The notes before it are counted, so that drums and synths are at the take they have in the song
    counted: song.counted.flatMap((clip) => [...between([clip], 0, begin).map((early) => ({ ...early, id: `${clip.id}<` })), ...between([clip], begin, end)]),
    brief: true, // it has a run-in of its own
    tailMode: 'cut',
    rangeStartBeats: begin,
    rangeEndBeats: end,
  });
  return slice(audioBuffer, skip, length);
}

// What these do follows from the sound that arrives. Others look at notes, at other channels or at the time of the song
const BY_SOUND = new Set(['MultiBandEQ', 'Imager', 'Limiter', 'Maximizer', 'Clipper', 'Compressor', 'Saturator', 'BassEnhancer808', 'DeEsser', 'OTT', 'Gate', 'Multiband', 'Spectrum', 'Spectrogram', 'Loudness', 'StereoField', 'Scope']);
/** Can this chain be tried on a recording of what arrives at it? */
export const worksBySound = (effects) => effects.every((fx) => fx.bypass || (BY_SOUND.has(fx.type) && !fx.settings?.scSourceId));

/** `sound`, which begins at `start` seconds of the song, through the master with these effects: the stretch `part` of it. */
export async function throughMaster(sound, start, [from, to], { master, effects, bpm, sampleRate, automation }) {
  const map = tempoMapOf(automation, bpm), begin = map.beatAfter(0, start), end = map.beatAfter(0, to);
  const clip = { id: 'mix', type: 'audio', audioBuffer: sound, startTime: begin, duration: end - begin, mixerChannelId: 'master' };
  const { audioBuffer } = await getRenderEngine().renderClipsToAudio([clip], {
    instruments: {}, patterns: {}, mixerTracks: { master: { ...master, insertEffects: effects, effects: undefined } },
    bpm, sampleRate, automation, counted: [], brief: true,
    includeTrackEffects: true, includeMasterEffects: true, applyMasterVolume: true,
    tailMode: 'cut', rangeStartBeats: begin, rangeEndBeats: end,
  });
  return slice(audioBuffer, Math.round(from * sampleRate) - Math.round(start * sampleRate), Math.round((to - from) * sampleRate));
}
