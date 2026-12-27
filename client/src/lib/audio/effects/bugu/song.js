/**
 * The song as one mixer insert hears it, in beats: strokes, chords, phrases and wiped bars.
 *
 * A song is { clips, patterns, instruments, tracks, bpm, tempo }: `clips` as in the arrangement, `instruments` and `tracks` as lists or by id,
 * `tempo` its map where an automation clip moves it.
 * Pattern mode is a song with a single clip; { loop: true } makes the pattern as long as the clip instead of its own length.
 */
import { patternSteps } from '@/lib/automation/automationValues';
import { toMidi } from '../../noteExpression';
import { read, slowed } from './reading.js';

const BAR = 4;
export const listOf = (value) => (Array.isArray(value) ? value : Object.entries(value || {}).map(([id, item]) => ({ id, ...item })));
const silenced = (item) => Boolean(item?.isMuted ?? item?.muted ?? item?.mute);

/** Notes of one pattern on these channels, in beats. */
export function notesOf(pattern, ids) {
  const notes = [];
  for (const id of ids) for (const n of pattern?.data?.[id] || []) {
    if (!n || n.isMuted) continue;
    const m = Number(toMidi(n.pitch ?? n.note)), t = Number(n.time ?? n.step ?? n.startTime ?? 0) / 4, strength = n.velocity ?? 100;
    // `length` may include the tail of a sample; what is drawn is how long the key is held
    const d = Number([n.visualLength, n.length, n.duration].find((v) => Number.isFinite(v) && v > 0) ?? 1) / 4;
    if (Number.isFinite(m) && Number.isFinite(t)) notes.push({ t, d, m, s: strength > 1 ? strength / 127 : strength, id });
  }
  return notes.sort((a, b) => a.t - b.t || a.m - b.m);
}

/** Who plays into the insert: `channels` with notes, and whether something else arrives there too. */
export function playersOf(trackId, { clips, patterns, instruments, tracks }) {
  const on = listOf(instruments).filter((i) => (i.mixerTrackId || 'master') === trackId && !silenced(i)), used = new Set(clips.map((c) => c.patternId));
  const channels = on.filter((i) => [...used].some((id) => patterns[id]?.data?.[i.id]?.some((n) => n && !n.isMuted)));
  const audio = clips.some((c) => c.type === 'audio' && !c.muted && (c.mixerChannelId || c.channelId || 'master') === trackId);
  const bus = trackId === 'master' || listOf(tracks).some((t) => t.id !== trackId && (t.output === trackId || t.sends?.some((s) => s.busId === trackId && s.level > 0)));
  return { channels, audio, bus };
}

const cache = new WeakMap(); // pattern -> what was read, for as long as the pattern stays as it is

function readPattern(pattern, ids, bpm, beats) {
  const key = `${ids.join()}|${bpm}|${beats}`;
  let own = cache.get(pattern);
  if (!own) cache.set(pattern, own = new Map());
  if (!own.has(key)) {
    const notes = notesOf(pattern, ids);
    own.set(key, { notes, ...read(notes, bpm, beats) });
  }
  return own.get(key);
}

/** Everything on the timeline, sorted. `phrases`: { beat, patternId, local }. */
export function layOut({ clips, patterns, bpm }, ids, wiped = {}) {
  const strokes = [], chords = [], phrases = [], bars = [];
  let dense = 0, plain = 0;
  for (const clip of clips) {
    const pattern = clip.type === 'audio' ? null : patterns[clip.patternId];
    if (!pattern || clip.muted) continue;
    const start = Number(clip.startTime) || 0, length = clip.loop ? clip.duration : patternSteps(pattern) / 4;
    const duration = Number(clip.duration) || length, offset = Number(clip.patternOffset || clip.offset || 0) / 4;
    const said = readPattern(pattern, ids, bpm, length), clean = (wiped[clip.patternId] || []).filter(Number.isInteger);
    if (said.strokes.length) { if (said.dense) dense++; else plain++; }
    for (let from = start - offset; from < start + duration - 1e-6; from += length) {
      const add = (list, into, make) => { for (const t of list) { const beat = from + t; if (beat >= start - 1e-6 && beat < start + duration - 1e-6) into.push(make(beat, t)); } };
      add(said.strokes, strokes, (beat) => beat);
      add(said.chords, chords, (beat) => beat);
      add(said.phrases, phrases, (beat, local) => ({ beat, patternId: clip.patternId, local }));
      for (const bar of clean) {
        const a = Math.max(start, from + bar * BAR), b = Math.min(start + duration, from + Math.min(length, (bar + 1) * BAR));
        if (b > a + 1e-6) bars.push([a, b]);
      }
    }
  }
  const once = (list) => list.sort((a, b) => a - b).filter((v, i) => !i || v - list[i - 1] > 1e-6);
  bars.sort((a, b) => a[0] - b[0]);
  const joined = [];
  for (const bar of bars) { const last = joined.at(-1); if (last && bar[0] <= last[1] + 1e-6) last[1] = Math.max(last[1], bar[1]); else joined.push([...bar]); }
  return { strokes: once(strokes), chords: once(chords), phrases: phrases.sort((a, b) => a.beat - b.beat), wiped: joined, dense: dense > plain };
}

/** For the processor: half speed moves everything to where it is heard. `idOf(phrase)` names the breath, or is null. */
export function scoreFor(laid, slow, idOf) {
  const move = (beat) => (slow ? slowed(beat, slow) : beat), keep = (beat) => beat !== null;
  return {
    strokes: laid.strokes.map(move).filter(keep), chords: laid.chords.map(move).filter(keep), wiped: laid.wiped, dense: laid.dense,
    breaths: laid.phrases.map((p) => ({ beat: move(p.beat), id: idOf(p) })).filter((p) => p.beat !== null && p.id),
  };
}
