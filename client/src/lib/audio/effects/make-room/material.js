/**
 * What a Yer aç listens to before anybody presses play: every passage of the song in which its bass and its kicks meet,
 * each passage once, rendered in the background by the same renderer as every export.
 *
 * A song is { clips, patterns, openId, instruments, tracks, bpm }: lists, `openId` the pattern that is open.
 */
import { patternSteps } from '@/lib/automation/automationValues';
import { cut, playInto } from '../../keyTracks.js';
import { before, sign, wordsOf } from '../bugu/raw.js';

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

/** Channels and clips behind a mixer track: { tracks, players, audio }. Mute and solo do not matter, they come and go. */
export function sourceOf(song, trackId) {
  const tracks = playInto(byId(song.tracks), trackId);
  const played = new Set(patternsOf(song).flatMap((id) => Object.entries(song.patterns[id].data || {}).filter(([, notes]) => notes?.some((n) => n && !n.isMuted)).map(([player]) => player)));
  return {
    tracks, players: song.instruments.filter((i) => tracks.has(i.mixerTrackId || 'master') && played.has(i.id)),
    audio: song.clips.some((clip) => clip.type === 'audio' && !clip.isFrozen && tracks.has(trackOf(clip))),
  };
}

/** The notes of a cut clip that belong to somebody we listen to, in beats of the clip. `ringing`: began before it. */
function notesIn(clip, pattern, ids) {
  const length = patternSteps(pattern) / 4, offset = (clip.patternOffset || 0) / 4, own = [], ringing = [];
  for (const id of ids) for (const note of pattern.data?.[id] || []) {
    if (!note || note.isMuted) continue;
    for (let at = timeOf(note) - offset; at < clip.duration - 1e-6; at += length) {
      if (at >= -1e-6) own.push([+at.toFixed(4), id, note]);
      else if (at + lengthOf(note) > 0.05) ringing.push([+at.toFixed(4), id, note]);
    }
  }
  return { own, ringing };
}
const words = ([at, id, { id: _, ...note }]) => [at, id, note]; // eslint-disable-line no-unused-vars

/**
 * The passages of the song: { passages: [{ key, line, from, to, at, meets }], where, lengths, beats, clips, unheard }.
 * `at`: where the passage begins in what is rendered, `clips`: that, for the renderer. `where`: for every line of time
 * ('song' or a pattern) the key of each of its passages, `lengths`: its beats.
 */
export function passagesOf(song, bass, kicks) {
  const { patterns, bpm } = song, low = bass.players.map((i) => i.id), high = kicks.flatMap((k) => k.players.map((i) => i.id)), ids = [...new Set([...low, ...high])];
  const lowTracks = bass.tracks, highTracks = new Set(kicks.flatMap((k) => [...k.tracks])), of = (patternId) => ({ id: 'open', patternId, startTime: 0, duration: patternSteps(patterns[patternId]) / 4 });
  const lines = [['song', song.clips], ...patternsOf(song).map((id) => [id, [of(id)]])];
  const found = new Map(), where = {}, lengths = {};
  for (const [line, clips] of lines) {
    const end = Math.max(0, ...clips.map((clip) => (Number(clip.startTime) || 0) + (Number(clip.duration) || 4)));
    where[line] = [];
    lengths[line] = end;
    for (let from = 0; from < end - 1e-6; from += PASSAGE) {
      const parts = [], heard = [], sounds = [];
      let ringing = [];
      for (const clip of clips) {
        const part = cut(clip, from, from + PASSAGE, bpm);
        if (!part) continue;
        if (part.type === 'audio') {
          if (!lowTracks.has(trackOf(part)) && !highTracks.has(trackOf(part))) continue;
          sounds.push([part.startTime - from, part.duration, part.assetId ?? part.sampleId, part.sampleOffset, part.gain, part.playbackRate, trackOf(part)]);
          parts.push(part);
        } else if (patterns[part.patternId]) {
          const notes = notesIn(part, patterns[part.patternId], ids), late = part.startTime - from;
          if (!notes.own.length && !notes.ringing.length) continue;
          heard.push(...notes.own.map(([at, id, note]) => [at + late, id, note]));
          if (late < 1e-6) ringing.push(...notes.ringing.filter(([, id]) => low.includes(id)));
          parts.push(part);
        }
      }
      const has = (own, tracks) => heard.some(([, id]) => own.includes(id)) || sounds.some((s) => tracks.has(s[6]));
      const meets = (ringing.length > 0 || has(low, lowTracks)) && has(high, highTracks);
      if (!parts.length) { where[line].push(null); continue; }
      heard.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1));
      const key = sign(JSON.stringify([heard.map(words), sounds, ringing.map(words)]));
      where[line].push(key);
      if (found.has(key)) { found.get(key).times++; continue; }
      const lead = ringing.length && from > 0 ? LEAD : 0;
      found.set(key, { key, line, clips, from, lead, to: Math.min(end, from + PASSAGE), meets, open: line === song.openId, times: 1, order: found.size });
    }
  }
  const all = [...found.values()], use = all.some((p) => p.meets) ? all.filter((p) => p.meets) : all.slice(0, 2), most = (LONGEST * bpm) / 60;
  let total = 0;
  const passages = use.sort((a, b) => b.open - a.open || b.times - a.times || a.order - b.order).filter((p) => { const long = p.to - p.from + p.lead + APART; if (total && total + long > most) return false; total += long; return true; }).sort((a, b) => a.order - b.order);
  const clips = [];
  let beats = APART, last = null; // a note at the very first sample of a render does not begin like the others
  for (const p of passages) {
    const follows = last && last.line === p.line && last.to === p.from;
    if (last && !follows) beats += APART;
    const from = p.from - (follows ? 0 : p.lead), shift = beats - from;
    for (const clip of p.clips) {
      const part = cut(clip, from, p.to, bpm);
      if (part) clips.push({ ...part, id: `${p.key}:${clips.length}`, startTime: part.startTime + shift });
    }
    p.at = p.from + shift;
    beats += p.to - from;
    last = p;
  }
  return { passages, where, lengths, beats, clips, unheard: use.length - passages.length };
}

const renders = new Map();

/** Mono sound of a mixer track over the passages, before its fader; with `effectId`, as it arrives at that effect. */
export async function soundOf(song, trackId, effectId, { clips, beats }, rate, change = null) {
  const { tracks, players } = sourceOf(song, trackId), all = byId(song.tracks), track = all[trackId], { bpm } = song;
  const chain = effectId ? before(track, effectId) : (track?.insertEffects || []).filter((fx) => !fx.bypass), open = { muted: false, mute: false, isMuted: false };
  const group = Object.fromEntries([...tracks].map((id) => [id, { ...all[id], mute: false, muted: false }]));
  group[trackId] = { ...group[trackId], insertEffects: chain, effects: undefined, gain: 1, volume: undefined, output: 'master', sends: [], ...(effectId && { pan: 0, mono: false }) };
  const instruments = Object.fromEntries(players.map((i) => [i.id, { ...i, ...open, ...change?.[i.id] }])), ids = players.map((i) => i.id);
  const own = clips.filter((clip) => (clip.type === 'audio' ? tracks.has(trackOf(clip)) : ids.some((id) => song.patterns[clip.patternId]?.data?.[id]?.length)));
  const frames = Math.round((beats * 60 * rate) / bpm);
  if (!own.length || !frames) return new Float32Array(frames);
  const patterns = Object.fromEntries([...new Set(own.map((clip) => clip.patternId).filter(Boolean))].map((id) => [id, { ...song.patterns[id], data: Object.fromEntries(ids.filter((i) => song.patterns[id].data[i]).map((i) => [i, song.patterns[id].data[i]])) }]));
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
    trackId, effectId, rate, bpm, beats, ...own.map((c) => [c.startTime, c.duration, c.patternOffset, c.assetId, c.sampleOffset, c.gain, c.patternId && wordsOf(song.patterns[c.patternId].data)].join()),
    ...Object.values(group).map((t) => [t.id, t.gain, t.pan, t.mono, t.output, ...(t.insertEffects || []).map((fx) => `${fx.type}${wordsOf(fx.settings)}`)].join()), ...Object.values(instruments).map(voiceOf), keys.length ? wordsOf(clips) : '',
  ].join('\n'));
  if (!renders.has(name)) {
    const making = (async () => {
      const { getRenderEngine } = await import('../../RenderEngine.js');
      const { audioBuffer } = await getRenderEngine().renderClipsToAudio(own, { patterns, instruments, mixerTracks: group, around, bpm, sampleRate: rate, includeTrackEffects: true, includeMasterEffects: false, tailMode: 'cut', rangeStartBeats: 0, rangeEndBeats: beats });
      const l = audioBuffer.getChannelData(0), r = audioBuffer.getChannelData(Math.min(1, audioBuffer.numberOfChannels - 1)), x = new Float32Array(frames);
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
