/**
 * The sound of a channel as it reaches Buğu, before it has been played: rendered in the background with the channel's own
 * instrument and the effects in front of Buğu, by the same renderer as every export.
 */
import { listOf, notesOf } from './song.js';

export const TAKE = 0.75; // seconds of a phrase that make its breath
const MATERIAL = 9; // seconds that tell how loud a melody is
const APART = 2.5; // seconds between two phrases in one render, so that one does not ring into the next
const KEEP = 32;

const words = new WeakMap();
/** What an object says, without its recordings. Remembered for as long as the object lives. */
export function wordsOf(object) {
  if (!object || typeof object !== 'object') return String(object);
  if (!words.has(object)) {
    words.set(object, JSON.stringify(object, (_, v) => {
      if (typeof v === 'function' || v instanceof Map || (v && typeof v.getChannelData === 'function')) return undefined;
      return ArrayBuffer.isView(v) ? v.length : v;
    }) || '');
  }
  return words.get(object);
}

/** 53 bits of a text. */
export function sign(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** The effects a sound has passed when it arrives at `effectId`. */
export function before(track, effectId) {
  const chain = track?.insertEffects || track?.effects || [], at = chain.findIndex((fx) => fx.id === effectId);
  return chain.slice(0, at < 0 ? 0 : at).filter((fx) => !fx.bypass);
}

/** Everything but the notes that decides how a channel sounds here. */
export const voiceOf = (channel, track, effectId, bpm, rate) => sign([
  wordsOf(channel), ...before(track, effectId).map((fx) => `${fx.type}${wordsOf(fx.settings || fx.parameters)}`), bpm, rate,
].join('\n'));

const opening = (pattern, channel, local, bpm) => {
  const end = (TAKE * bpm) / 60;
  return (pattern?.data?.[channel.id] || []).filter((n) => {
    const t = Number(n?.time ?? n?.step ?? n?.startTime ?? 0) / 4 - local;
    return n && !n.isMuted && t > -1e-3 && t < end;
  }).map((n) => ({ ...n, at: Number(n.time ?? n.step ?? n.startTime ?? 0) / 4 - local }));
};

/** The same first notes on the same instrument give the same breath, wherever they stand. */
export const phraseId = (voice, pattern, channel, local, bpm) => sign(`${voice}${JSON.stringify(opening(pattern, channel, local, bpm).map((n) => [
  +n.at.toFixed(4), n.pitch ?? n.note, n.velocity, n.length ?? n.duration, n.pan, n.modWheel, n.aftertouch, n.slideTargetPitch, n.pitchBend,
]))}`);

async function render(notes, seconds, { channel, track, effectId, bpm, rate, song }) {
  const { getRenderEngine } = await import('../../RenderEngine.js');
  const steps = Math.ceil((seconds * bpm) / 15), trackId = track.id;
  const { audioBuffer } = await getRenderEngine().renderClipsToAudio([{ id: 'bugu', type: 'pattern', patternId: 'bugu', startTime: 0, duration: steps / 4 }], {
    patterns: { bugu: { id: 'bugu', data: { [channel.id]: notes }, length: steps } },
    instruments: { [channel.id]: { ...channel, muted: false, mute: false, isMuted: false, mixerTrackId: trackId } },
    mixerTracks: { [trackId]: { ...track, insertEffects: before(track, effectId), effects: undefined, gain: 1, volume: undefined, pan: 0, mute: false, muted: false, mono: false, output: 'master', sends: [] } },
    bpm, sampleRate: rate, includeTrackEffects: true, includeMasterEffects: false, tailMode: 'cut', rangeStartBeats: 0, rangeEndBeats: steps / 4, song,
  });
  return [0, 1].map((c) => audioBuffer.getChannelData(Math.min(c, audioBuffer.numberOfChannels - 1)));
}

const raws = new Map();
const remember = (id, x) => { raws.delete(id); raws.set(id, x); while (raws.size > KEEP) raws.delete(raws.keys().next().value); return x; };

/** The first moments of phrases: [{ id, x }]. `phrases` are { id, patternId, local }; what has been rendered before is not rendered again. */
export async function rawPhrases(phrases, patterns, place) {
  const missing = phrases.filter((p) => !raws.has(p.id));
  for (let i = 0; i < missing.length; i += 8) {
    const part = missing.slice(i, i + 8), { bpm, rate, channel } = place, slot = Math.ceil((APART * bpm) / 60), notes = [];
    part.forEach((p, k) => {
      for (const { at, ...n } of opening(patterns[p.patternId], channel, p.local, bpm)) {
        const time = (slot * k + Math.max(0, at)) * 4;
        notes.push({ ...n, time, startTime: undefined, step: undefined, length: Math.min(Number(n.length ?? n.duration) || 1, (TAKE * bpm) / 15) });
      }
    });
    const x = await render(notes, (slot * part.length * 60) / bpm, place);
    part.forEach((p, k) => {
      const from = Math.round((slot * k * 60 * rate) / bpm);
      remember(p.id, x.map((ch) => ch.slice(from, from + Math.ceil(TAKE * rate))));
    });
  }
  return phrases.filter((p) => raws.has(p.id)).map((p) => ({ id: p.id, x: raws.get(p.id) }));
}

/** Up to nine seconds of the busiest pattern, from its first note on: { x, beat, patternId }. Null without notes. */
export async function material(song, place) {
  let best = null;
  for (const id of new Set(song.clips.map((c) => c.patternId))) {
    const count = notesOf(song.patterns[id], [place.channel.id]).length;
    if (count && (!best || count > best.count)) best = { id, count };
  }
  if (!best) return null;
  const pattern = song.patterns[best.id], beat = Math.floor(notesOf(pattern, [place.channel.id])[0].t), last = beat + (MATERIAL * place.bpm) / 60;
  const notes = pattern.data[place.channel.id].filter((n) => { const t = Number(n?.time ?? n?.step ?? n?.startTime ?? 0) / 4; return n && !n.isMuted && t >= beat && t < last; })
    .map((n) => ({ ...n, time: Number(n.time ?? n.step ?? n.startTime ?? 0) - beat * 4, startTime: undefined, step: undefined }));
  const end = Math.max(...notes.map((n) => n.time / 4 + (Number(n.length ?? n.duration) || 1) / 4));
  const id = sign(`${place.voice}m${JSON.stringify(notes.map((n) => [n.time, n.pitch ?? n.note, n.velocity, n.length]))}`);
  const seconds = Math.min(MATERIAL, Math.max(1.5, (end * 60) / place.bpm + 0.5));
  const x = raws.get(id) || remember(id, await render(notes, seconds, place));
  return { x, beat, patternId: best.id };
}

export const trackOf = (tracks, id) => listOf(tracks).find((t) => t.id === id);
