/** A choice belongs to the note in its pattern, wherever the clip plays. Never guess an id from pitch or position. */
import { GLIDE } from '../../../../../public/worklets/delay/rules.js';
import { patternSteps } from '@/lib/automation/automationValues';
import { padAt } from '../../instruments/sample/pads.js';
import { toMidi } from '../../noteExpression.js';
import { phrasesOf, strokesOf } from '../bugu/reading.js';
import { listOf } from '../bugu/song.js';
import { channelsInto, soundId } from '../transient/sounds.js';

export const valid = (id) => Number.isFinite(id) || (typeof id === 'string' && id.trim().length > 0);
export const key = ({ patternId, instrumentId, noteId }) => JSON.stringify([patternId, instrumentId, noteId]);

/** only: null | { notes: [{ patternId, instrumentId, noteId }] }. Shortcuts also return this, never a rule. */
export function cleanOnly(only) {
  const found = new Map();
  if (Array.isArray(only?.notes)) for (const note of only.notes) {
    const { patternId, instrumentId, noteId } = note || {};
    if ([patternId, instrumentId, noteId].every(valid)) found.set(key(note), { patternId, instrumentId, noteId });
  }
  return found.size ? { notes: [...found.values()] } : null;
}

function players(song, trackId) {
  const into = trackId === 'master'
    ? new Set(listOf(song.tracks).filter((t) => !t.mute && !t.muted).map((t) => t.id))
    : channelsInto(song.tracks, trackId);
  return listOf(song.instruments).filter((i) => into.has(i.mixerTrackId || 'master') && !i.muted && !i.mute && !i.isMuted);
}

/** Notes as played, in beats. A note without an id can close the gate but cannot be picked. */
export function notesIn(song, trackId) {
  const instruments = players(song, trackId), score = [];
  for (const clip of song.clips) {
    const { patternId } = clip, pattern = song.patterns[patternId];
    if (!pattern || clip.muted || clip.type === 'audio' || clip.type === 'automation') continue;
    // Open patterns come from songNow / RenderEngine with calculatePatternLoopLength.
    // Arrangement clips keep their saved period until setPatternData changes the end.
    const length = clip.loop ? Number(clip.duration) : patternSteps(pattern) / 4, start = Number(clip.startTime) || 0;
    const end = start + (Number(clip.duration) || length), offset = Number(clip.patternOffset || clip.offset || 0) / 4;
    if (!(length > 0) || !Number.isFinite(end - offset)) continue;
    for (const instrument of instruments) {
      const instrumentId = instrument.id, list = pattern.data?.[instrumentId];
      if (!Array.isArray(list)) continue;
      for (const note of list) {
        if (!note || note.isMuted) continue;
        const m = toMidi(note.pitch ?? note.note ?? 60), pad = instrument.pads?.length ? padAt(instrument.pads, m) : null;
        if (instrument.pads?.length && (!pad || pad.muted)) continue;
        const t = Number(note.time ?? note.step ?? note.startTime ?? 0) / 4, velocity = note.velocity ?? 100;
        if (!Number.isFinite(t)) continue;
        const d = ([note.visualLength, note.length, note.duration].find((v) => Number.isFinite(v) && v > 0) || 1) / 4;
        const first = Math.max(0, Math.ceil((offset - t - 1e-9) / length));
        for (let rep = first; rep * length + t - offset < end - start - 1e-9; rep++) {
          const beat = start + (rep * length + t - offset);
          score.push({ patternId, instrumentId, noteId: note.id, sound: soundId(instrument, pad), beat, m, d, s: velocity > 1 ? velocity / 127 : velocity });
        }
      }
    }
  }
  // Within one gate fade the second hit would cut off the first. Keep their actual times for drawing.
  score.sort((a, b) => a.beat - b.beat);
  let onset;
  for (const note of score) {
    const gap = onset == null ? Infinity : song.tempo?.secondsBetween(onset, note.beat) ?? (note.beat - onset) * 60 / (song.bpm || 120);
    if (gap > GLIDE) onset = note.beat;
    note.onset = onset;
  }
  return score;
}

/** One mixed signal: any chosen note at an onset opens it, even if another strikes with it. */
export function turnsOf(song, only, trackId) {
  const choice = cleanOnly(only);
  if (!choice) return null;
  const score = notesIn(song, trackId);
  if (!score.length) return null;
  const wanted = new Set(choice.notes.map(key)), turns = [];
  for (let i = 0; i < score.length;) {
    const beat = score[i].onset;
    let open = false;
    do { if (wanted.has(key(score[i]))) open = true; i++; } while (i < score.length && score[i].onset === beat);
    if (open !== turns.at(-1)?.open) turns.push({ beat, open });
  }
  if (turns.some((turn) => turn.open)) return turns;
  // A different pattern or a trimmed clip can still leave the choice elsewhere. Deleting the last pick restores all echoes.
  const here = new Set(players(song, trackId).map((i) => i.id));
  return choice.notes.some(({ patternId, instrumentId, noteId }) => here.has(instrumentId)
    && song.patterns[patternId]?.data?.[instrumentId]?.some((n) => n?.id === noteId && !n.isMuted)) ? turns : null;
}

export function hitsOf(song, trackId, sound, score = notesIn(song, trackId)) {
  return cleanOnly({ notes: score.filter((note) => note.sound === sound) });
}

/** The stroke before each new phrase, including the whole chord. The last stroke ends the song. */
export function phraseEnds(song, trackId, score = notesIn(song, trackId)) {
  const bpm = song.bpm || 120, strokes = strokesOf(score.map((n) => ({ ...n, t: n.beat })), bpm);
  if (!strokes.length) return null;
  const beats = Math.max(...song.clips.map((c) => (Number(c.startTime) || 0) + (Number(c.duration) || 0)), strokes.at(-1).t + 0.25);
  const starts = new Set(phrasesOf(strokes, bpm, beats));
  const duration = (stroke) => Math.max(...stroke.notes.map((n) => n.t + n.d - stroke.t));
  return cleanOnly({ notes: strokes.flatMap((stroke, i) => {
    const held = duration(stroke) >= 1.5 && duration(stroke) >= duration(strokes.at(i - 1)) * 1.5;
    return held || i === strokes.length - 1 || starts.has(strokes[i + 1].t) ? stroke.notes : [];
  }) });
}
