/**
 * What a Dalgakıran listens to before anybody presses play: every passage of the song in which its bass and its kicks meet,
 * each passage once, rendered in the background by the same renderer as every export.
 *
 * A song is { clips, patterns, openId, instruments, tracks, bpm, tempo }: lists, `openId` the pattern that is open, `tempo` its
 * map where an automation clip moves it. The same notes at another tempo are another passage: their hits lie closer or wider.
 */
import { patternSteps } from '@/lib/automation/automationValues';
import { mapOfPart } from '@/lib/automation/tempoMap';
import { cut, playInto, plays } from '../../keyTracks.js';
import { before, sign, wordsOf } from '../bugu/raw.js';
import { UNDER, partsOf } from './settings.js';

const PASSAGE = 16; // beats that are listened to together
export const LONGEST = 90; // seconds of music it listens to. Longer songs: the passages that come most often
const APART = 1; // beat of silence between passages that do not follow each other
const LEAD = 4; // beats before a passage that begins in the middle of a note
const KEEP = 12;

export const byId = (list) => Object.fromEntries(list.map((item) => [item.id, item]));
const timeOf = (note) => Number(note.time ?? note.step ?? note.startTime ?? 0) / 4;
const lengthOf = (note) => (Number([note.length, note.duration, note.visualLength].find((v) => Number.isFinite(v) && v > 0)) || 1) / 4;
const trackOf = (clip) => clip.mixerChannelId || clip.channelId;

/** The patterns that count. A sketch that is nowhere in the song says nothing about it, unless it is open or there is no song yet. */
function patternsOf({ patterns, clips, openId }) {
  const arranged = new Set(clips.map((clip) => clip.patternId).filter(Boolean));
  return Object.keys(patterns).filter((id) => id === openId || !arranged.size || arranged.has(id));
}

/**
 * What sounds behind a mixer track, or in one kick of it (see settings.js): { tracks, players, audio, plays }. Mute and solo do
 * not matter, they come and go. `plays(instrument, note)`: is this note part of it? `without`: kicks that are left out.
 */
export function sourceOf(song, id, without = []) {
  const { track, instrument, note: pad, mark } = partsOf(id), tracks = instrument === null ? playInto(byId(song.tracks), track) : new Set([track]);
  const out = without.map(partsOf), mine = instrument === null ? (i) => tracks.has(i.mixerTrackId || 'master') : (i) => (mark ? i.id === id : i.id === instrument && (i.mixerTrackId || 'master') === track);
  const own = instrument === null ? (i, note) => !out.some((kick) => kick.instrument === i.id && plays(i, kick.note, note)) : (i, note) => Boolean(mark) || plays(i, pad, note);
  const patterns = patternsOf(song).map((key) => song.patterns[key].data || {}), players = song.instruments.filter((i) => mine(i) && patterns.some((data) => data[i.id]?.some((n) => n && !n.isMuted && own(i, n))));
  return { tracks, players, audio: instrument === null && song.clips.some((clip) => clip.type === 'audio' && !clip.isFrozen && tracks.has(trackOf(clip))), plays: own };
}

/** What is below UNDER Hz: the filter of the browser, sample for sample (see MixerInsert.setKeys). */
export function under(x, rate) {
  const w = (2 * Math.PI * UNDER) / rate, c = Math.cos(w), al = Math.sin(w) / Math.SQRT2, a = 1 + al, k = (1 - c) / 2 / a, y = new Float32Array(x.length);
  let u = 0, v = 0;
  for (let i = 0; i < x.length; i++) { const s = x[i], q = k * s + u; u = 2 * k * s + ((2 * c) / a) * q + v; v = k * s - ((1 - al) / a) * q; y[i] = q; }
  return y;
}

/**
 * The kicks of a meeting, over the passages: [{ x, ear, gain }]. x: as it meets the bass, ear: as the effect hears it. That is
 * another sound when the kick shares a channel that has effects, passes a group that has some, or lies in a drum loop.
 */
export function kicksOf(song, [, effectId], { kicks }, laid, rate, change) {
  const tracks = Array.isArray(song.tracks) ? byId(song.tracks) : song.tracks;
  return Promise.all(kicks.map(async ({ id, track, own, low, gain, through, bare }) => {
    if (own) { const x = await soundOf(song, id, effectId, laid, rate, { change }); return { x, ear: x, gain }; }
    const [x, ear] = await Promise.all([soundOf(song, id, null, laid, rate, { change, through }), bare || through.length ? soundOf(song, id, null, laid, rate, { change, bare }) : null]);
    if (!ear && !low) return { x, ear: x, gain };
    const passes = through.length ? (tracks[track]?.gain ?? 1) / gain : 1, heard = low ? under(ear || x, rate) : ear;
    return { x, ear: passes === 1 ? heard : heard.map((v) => v * passes), gain };
  }));
}
/** All of them as one: { kick, ear }, ear null when it is the same sound. */
export function together(parts, length = parts[0].x.length) {
  const sum = (name) => { const y = new Float32Array(length); for (const part of parts) for (let i = 0; i < Math.min(length, part[name].length); i++) y[i] += part[name][i] * part.gain; return y; };
  return { kick: sum('x'), ear: parts.some(({ x, ear }) => x !== ear) ? sum('ear') : null };
}

/** The notes of a cut clip that belong to somebody we listen to, in beats of the clip. `voices`: [[instrument, sources it belongs to, is bass]]. `ringing`: began before it. */
function notesIn(clip, pattern, voices) {
  const length = patternSteps(pattern) / 4, offset = (clip.patternOffset || 0) / 4, own = [], ringing = [];
  for (const [player, source, low] of voices) for (const note of pattern.data?.[player.id] || []) {
    if (!note || note.isMuted || !source.plays(player, note)) continue;
    const { id } = player;
    for (let at = timeOf(note) - offset; at < clip.duration - 1e-6; at += length) {
      if (at >= -1e-6) own.push([+at.toFixed(4), id, note, low]);
      else if (at + lengthOf(note) > 0.05) ringing.push([+at.toFixed(4), id, note, low]);
    }
  }
  return { own, ringing };
}
const words = ([at, id, { id: _, ...note }]) => [at, id, note]; // eslint-disable-line no-unused-vars

/**
 * The passages of the song: { passages: [{ key, line, from, to, at, meets }], where, lengths, beats, clips, tempo, unheard }.
 * `at`: where the passage begins in what is rendered, `clips`: that, for the renderer, `tempo`: its map, null at one tempo. `where`: for every line of time
 * ('song' or a pattern) the key of each of its passages, `lengths`: its beats.
 */
export function passagesOf(song, bass, kicks) {
  const { patterns, bpm, tempo = null } = song, voices = [[bass, true], ...kicks.map((kick) => [kick, false])].flatMap(([source, low]) => source.players.map((i) => [i, source, low]));
  const lowTracks = bass.tracks, highTracks = new Set(kicks.filter((k) => k.audio).flatMap((k) => [...k.tracks])), of = (patternId) => ({ id: 'open', patternId, startTime: 0, duration: patternSteps(patterns[patternId]) / 4 });
  const lines = [['song', song.clips], ...patternsOf(song).map((id) => [id, [of(id)]])];
  const found = new Map(), said = new Map(), where = {}, lengths = {}; // said: the same notes, at any tempo
  for (const [line, clips] of lines) {
    const end = Math.max(0, ...clips.map((clip) => (Number(clip.startTime) || 0) + (Number(clip.duration) || 4)));
    const map = line === 'song' ? tempo : null; // a pattern by itself plays at the tempo of the project
    where[line] = [];
    lengths[line] = end;
    for (let from = 0; from < end - 1e-6; from += PASSAGE) {
      const parts = [], heard = [], sounds = [];
      let ringing = [];
      for (const clip of clips) {
        const part = cut(clip, from, from + PASSAGE, bpm, map);
        if (!part) continue;
        if (part.type === 'audio') {
          if (!lowTracks.has(trackOf(part)) && !highTracks.has(trackOf(part))) continue;
          sounds.push([part.startTime - from, part.duration, part.assetId ?? part.sampleId, part.sampleOffset, part.gain, part.playbackRate, trackOf(part)]);
          parts.push(part);
        } else if (patterns[part.patternId]) {
          const notes = notesIn(part, patterns[part.patternId], voices), late = part.startTime - from;
          if (!notes.own.length && !notes.ringing.length) continue;
          heard.push(...notes.own.map(([at, ...rest]) => [at + late, ...rest]));
          if (late < 1e-6) ringing.push(...notes.ringing.filter(([, , , low]) => low));
          parts.push(part);
        }
      }
      const has = (side, tracks) => heard.some(([, , , low]) => low === side) || sounds.some((s) => tracks.has(s[6]));
      const meets = (ringing.length > 0 || has(true, lowTracks)) && has(false, highTracks);
      if (!parts.length) { where[line].push(null); continue; }
      heard.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1));
      const notes = sign(JSON.stringify([heard.map(words), sounds, ringing.map(words)])), lead = ringing.length && from > 0 ? LEAD : 0, to = Math.min(end, from + PASSAGE), open = line === song.openId;
      if (!said.has(notes)) said.set(notes, { times: 0, kinds: 0, key: null });
      const own = said.get(notes), pace = map && mapOfPart(bpm, map.changes(from - lead, to));
      // Patterns that nobody has open only tell what the song does not
      const key = own.key && line !== 'song' && !open ? own.key : pace ? sign(`${notes}${JSON.stringify(pace.beats.map((beat, i) => [+(beat - from).toFixed(4), +pace.tempos[i].toFixed(3)]))}`) : notes;
      own.key ||= key;
      own.times++;
      where[line].push(key);
      if (found.has(key)) continue;
      const long = (map ? (map.secondsBetween(from - lead, to) * bpm) / 60 : to - from + lead) + APART;
      found.set(key, { key, line, clips, from, lead, to, meets, open, map, own, turn: own.kinds++, long, order: found.size });
    }
  }
  const all = [...found.values()], use = all.some((p) => p.meets) ? all.filter((p) => p.meets) : all.slice(0, 2), most = (LONGEST * bpm) / 60;
  let total = 0;
  const passages = use.sort((a, b) => b.open - a.open || a.turn - b.turn || b.own.times - a.own.times || a.order - b.order).filter(({ long }) => { if (total && total + long > most) return false; total += long; return true; }).sort((a, b) => a.order - b.order);
  if (tempo) { // what was left out is shown as the same notes at the nearest tempo
    const speed = (p) => Math.log((p.to - p.from + p.lead) / (p.long - APART));
    const shown = (key) => {
      const p = found.get(key), alike = passages.filter((q) => q.own === p?.own);
      return !alike.length || alike.includes(p) ? key : alike.reduce((a, b) => (Math.abs(speed(b) - speed(p)) < Math.abs(speed(a) - speed(p)) ? b : a)).key;
    };
    for (const line of Object.keys(where)) where[line] = where[line].map(shown);
  }
  const clips = [], pieces = [];
  let beats = APART, last = null; // a note at the very first sample of a render does not begin like the others
  for (const p of passages) {
    const follows = last && last.line === p.line && last.to === p.from;
    if (last && !follows) { pieces.push({ beat: beats, bpm }); beats += APART; }
    const from = p.from - (follows ? 0 : p.lead), shift = beats - from;
    for (const clip of p.clips) {
      const part = cut(clip, from, p.to, bpm, p.map);
      if (part) clips.push({ ...part, id: `${p.key}:${clips.length}`, startTime: part.startTime + shift });
    }
    for (const piece of p.map ? p.map.changes(from, p.to) : [{ beat: from, bpm }]) pieces.push({ beat: piece.beat + shift, bpm: piece.bpm });
    p.at = p.from + shift;
    beats += p.to - from;
    last = p;
  }
  return { passages, where, lengths, beats, clips, tempo: mapOfPart(bpm, pieces), unheard: use.length - passages.length };
}

const renders = new Map();

/**
 * Mono sound of a mixer track, or of one kick of it, over the passages, before its fader; with `effectId`, as it arrives at that
 * effect. `change`: other values for its instruments, `without`: kicks that are left out, `bare`: without the effects of the
 * channel, `through`: with its fader and on through these groups, `wide`: both sides, [left, right].
 */
export async function soundOf(song, id, effectId, { clips, beats, tempo = null }, rate, { change = null, without = [], bare = false, through = [], wide = false } = {}) {
  const { track: trackId, instrument: single } = partsOf(id), { tracks, players, plays: belongs } = sourceOf(song, id, without), all = byId(song.tracks), track = all[trackId], { bpm } = song;
  const chain = bare ? [] : effectId ? before(track, effectId) : (track?.insertEffects || []).filter((fx) => !fx.bypass), open = { muted: false, mute: false, isMuted: false };
  const group = Object.fromEntries([...tracks].map((id) => [id, { ...all[id], mute: false, muted: false }]));
  group[trackId] = { ...group[trackId], insertEffects: chain, effects: undefined, gain: 1, volume: undefined, output: 'master', sends: [], ...(effectId && { pan: 0, mono: false }) };
  if (through.length) {
    group[trackId] = { ...group[trackId], gain: track?.gain ?? 1, output: through[0] };
    through.forEach((bus, i) => { group[bus] = { ...all[bus], mute: false, muted: false, sends: [], output: through[i + 1] || 'master' }; });
  }
  const instruments = Object.fromEntries(players.map((i) => [i.id, { ...i, ...open, ...(single !== null && { mixerTrackId: trackId, chokeGroup: null }), ...change?.[i.id] }])), ids = players.map((i) => i.id);
  const own = clips.filter((clip) => (clip.type === 'audio' ? tracks.has(trackOf(clip)) : ids.some((id) => song.patterns[clip.patternId]?.data?.[id]?.length)));
  const frames = Math.round(tempo ? tempo.secondsBetween(0, beats) * rate : (beats * 60 * rate) / bpm);
  if (!own.length || !frames) return wide ? [new Float32Array(frames), new Float32Array(frames)] : new Float32Array(frames);
  const patterns = Object.fromEntries([...new Set(own.map((clip) => clip.patternId).filter(Boolean))].map((id) => [id, { ...song.patterns[id], data: Object.fromEntries(players.filter((i) => song.patterns[id].data[i.id]).map((i) => [i.id, song.patterns[id].data[i.id].filter((note) => note && belongs(i, note))])) }]));
  // A compressor in front that is pushed down by the kick has to hear it here too
  const keys = Object.values(group).flatMap((t) => (t.insertEffects || []).filter((fx) => !fx.bypass && fx.settings?.scSourceId).map((fx) => fx.settings.scSourceId)).filter((id) => all[id] && !tracks.has(id));
  let around;
  if (keys.length) {
    around = clips.map((clip) => ({ ...clip, id: `around:${clip.id}`, ...(clip.patternId && { patternId: `around:${clip.patternId}` }) }));
    for (const clip of clips) if (clip.patternId) patterns[`around:${clip.patternId}`] = song.patterns[clip.patternId];
    for (const id of keys) for (const t of playInto(all, id)) group[t] ||= { ...all[t], mute: false, muted: false };
    for (const i of song.instruments) if (group[i.mixerTrackId] && !instruments[i.id]) instruments[i.id] = { ...i, ...open };
  }
  const name = sign([
    wide ? 'wide' : '', trackId, effectId, rate, bpm, beats, ...own.map((c) => [c.startTime, c.duration, c.patternOffset, c.assetId, c.sampleOffset, c.gain, c.patternId && wordsOf(patterns[c.patternId].data)].join()),
    ...Object.values(group).map((t) => [t.id, t.gain, t.pan, t.mono, t.output, ...(t.insertEffects || []).map((fx) => `${fx.type}${wordsOf(fx.settings)}`)].join()), ...Object.values(instruments).map(voiceOf), keys.length ? wordsOf(clips) : '', ...(tempo ? [wordsOf(tempo)] : []),
  ].join('\n'));
  if (!renders.has(name)) {
    const making = (async () => {
      const { getRenderEngine } = await import('../../RenderEngine.js');
      const { audioBuffer } = await getRenderEngine().renderClipsToAudio(own, { patterns, instruments, mixerTracks: group, around, bpm, tempo, sampleRate: rate, includeTrackEffects: true, includeMasterEffects: false, tailMode: 'cut', rangeStartBeats: 0, rangeEndBeats: beats, olderLevels: true }); // what the effect does in finished songs was measured like this
      const l = audioBuffer.getChannelData(0), r = audioBuffer.getChannelData(Math.min(1, audioBuffer.numberOfChannels - 1)), x = new Float32Array(frames);
      if (wide) return [l, r].map((side) => { const y = new Float32Array(frames); y.set(side.subarray(0, frames)); return y; });
      for (let i = 0; i < Math.min(frames, l.length); i++) x[i] = (l[i] + r[i]) / 2;
      return x;
    })();
    renders.set(name, making);
    making.catch(() => renders.delete(name));
    while (renders.size > KEEP) renders.delete(renders.keys().next().value);
  }
  return renders.get(name);
}

const buffers = new WeakMap();
let count = 0;
/** What an instrument says, and which recording it plays. */
function voiceOf(instrument) {
  const { audioBuffer: buffer } = instrument;
  if (buffer && typeof buffer === 'object' && !buffers.has(buffer)) buffers.set(buffer, ++count);
  return `${wordsOf(instrument)}${buffer ? buffers.get(buffer) : ''}`;
}

/** Forget what was rendered: the last effect is gone. */
export const emptyRenders = () => renders.clear();
