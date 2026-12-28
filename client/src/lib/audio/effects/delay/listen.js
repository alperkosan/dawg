/** The same score as the live gate, with the renderer's track index and automation. */
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { useMixerStore } from '@/store/useMixerStore';
import { automationPlan, isAutomation } from '@/lib/automation/songAutomation';
import { TempoMap } from '@/lib/automation/tempoMap';
import { movedBy, hear, RATE } from '../transient/listen.js';
import { partFor } from '../limiter/listen.js';
import { soundsIn } from '../transient/sounds.js';
import { cleanOnly, hitsOf, key, notesIn, phraseEnds, valid } from './notes.js';

export const PAGE = 8;
export const pageAt = (beat) => Math.max(0, Math.floor(beat / PAGE) * PAGE);

export function scoreOf(live, at) {
  const [id] = at, { arrangementClips, arrangementTracks, activePatternId } = useArrangementStore.getState();
  const songMode = usePlaybackStore.getState().playbackMode === 'song', { mutedChannels } = useMixerStore.getState();
  const tracks = Object.fromEntries(live.tracks.map((t) => [t.id, { ...t, mute: mutedChannels.has(t.id) }]));
  const clips = live.clips.filter((c) => !isAutomation(c)).map((c) => !songMode ? { ...c, id: 'open', type: 'pattern' } : c);
  const song = {
    ...live, tracks, clips, line: songMode ? 'song' : activePatternId, map: live.tempo || new TempoMap(live.bpm),
    plan: songMode ? automationPlan(arrangementClips, arrangementTracks) : new Map(),
    beats: clips.reduce((end, c) => Math.max(end, (+c.startTime || 0) + (+c.duration || 4)), 0),
  };
  const part = partFor(song, at), audio = part.clips.filter((c) => c.type === 'audio');
  const send = id !== 'master' && live.tracks.some((t) => t.sends?.some((s) => s.busId === id));
  const sounds = new Map(soundsIn(song, id).map((s) => [s.id, s]));
  const names = new Map(live.instruments.map((i) => [i.id, i.name]));
  const score = notesIn(song, id).map((n) => ({
    ...n, key: key(n), name: sounds.get(n.sound)?.name || names.get(n.instrumentId) || n.sound,
    pad: Boolean(sounds.get(n.sound)?.pad), selectable: valid(n.patternId) && valid(n.instrumentId) && valid(n.noteId),
  }));
  const snare = [...sounds.values()].find((s) => /snare|trampet|\bsd\b/i.test(s.name));
  const many = new Set(score.map((n) => n.sound)).size > 1;
  const kit = many && snare;
  const shortcut = kit ? hitsOf(song, id, snare.id, score) : phraseEnds(song, id, score);
  const counts = new Map();
  for (const n of score) counts.set(n.key, (counts.get(n.key) || 0) + 1);
  const first = Math.min(score[0]?.beat ?? Infinity, ...audio.map((c) => +c.startTime || 0));
  return { song, part, score, counts, audio, send, many, kit, shortcut, moves: movedBy(song, at),
    first: Number.isFinite(first) ? pageAt(first) : 0, last: pageAt(song.beats - 1e-6) };
}

export function pageOf(source, from) {
  const { score, audio, many, song } = source;
  const notes = score.filter((n) => n.beat < from + PAGE && n.beat + n.d > from)
    .map((n) => ({ ...n, beat: n.beat - from, len: n.d, lane: many ? n.sound : n.m }));
  const recording = audio.some((c) => c.startTime < from + PAGE && c.startTime + c.duration > from);
  return { notes, from, many, beats: PAGE, map: song.map, recording, record: recording && !notes.length, empty: !recording && !notes.length };
}

export function selection(source, only) {
  const { song, counts } = source;
  const choices = cleanOnly(only)?.notes.filter((n) => counts.has(key(n)) ||
    song.patterns[n.patternId]?.data?.[n.instrumentId]?.some((v) => v?.id === n.noteId && !v.isMuted)) || [];
  return new Set(choices.map(key));
}

/** Render up to a point in the chain, or all the way out. A marker after the last insert lets partFor include it too. */
function through(song, [id, effectId], settings, master) {
  const own = song.tracks[id], chain = own.insertEffects.map((fx) => fx.id !== effectId ? fx : { ...fx, bypass: !settings, settings });
  const target = master ? 'master' : id, end = chain.findIndex((fx) => fx.id === effectId);
  const tracks = { ...song.tracks, [id]: { ...own, insertEffects: master ? chain : chain.slice(0, end + 1) } };
  const marker = { id: 'delay-listen-end' };
  tracks[target] = { ...tracks[target], insertEffects: [...tracks[target].insertEffects, marker] };
  return partFor({ ...song, tracks }, [target, marker.id]);
}

async function excerpt(song, part, from) {
  const r = await hear(song, { part }, [from, from + PAGE]);
  return r.x.map((ch) => ch.subarray(r.from));
}

export async function waveform({ song, part }, from, worker) {
  const dry = await excerpt(song, part, from);
  const edges = Array.from({ length: 321 }, (_, i) => Math.round(song.map.secondsBetween(from, from + PAGE * i / 320) * RATE));
  return worker('wave', { dry, edges });
}

export async function sample({ song, part }, at, from, settings, run, left) {
  const read = (path) => excerpt(song, path, from);
  const dry = await read(part);
  if (left()) return null;
  const wet = await read(through(song, at, settings, false));
  if (left()) return null;
  // Keep automation on the other controls, but the reference must not regenerate.
  const plan = new Map([...song.plan].filter(([, { target }]) => target.effectId !== at[1] || !['feedbackLeft', 'feedbackRight'].includes(target.key)));
  const first = await read(through({ ...song, plan }, at, { ...settings, feedbackLeft: 0, feedbackRight: 0 }, false));
  if (left()) return null;
  const base = await read(through(song, at, null, true));
  if (left()) return null;
  const mix = await read(through(song, at, settings, true));
  if (left()) return null;
  return run('measure', { rate: RATE, dry, wet, first, base, mix, volume: song.tracks.master?.gain ?? 1, settings });
}
