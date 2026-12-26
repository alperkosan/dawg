/**
 * Which channels are the kick? The sound decides (public/worklets/make-room/kind.js); a name only where nothing can be
 * heard in advance, or between a kick and an 808 that both ring long.
 */
import { sign } from '../bugu/raw.js';
import { byId, sourceOf } from './material.js';

const NAMED = /kick|\bbd\b|bass ?drum|\bkik\b|vuruş/i;
const LISTEN = 0.8; // seconds of a recording that tell what it is
const NEAR = 14; // dB. A second kick further below the first one changes nothing in the bass

const known = new Map(); // recording -> kind

/** The first moments of a sampler's recording, mono, or null for a synth, a kit or a multisample. */
function shotOf(instrument) {
  const { audioBuffer: buffer, multiSamples, pads } = instrument;
  if (!buffer?.getChannelData || pads || multiSamples?.length) return null;
  const from = Math.floor((instrument.sampleStart || 0) * buffer.length), n = Math.min(buffer.length - from, Math.round(LISTEN * buffer.sampleRate)), x = new Float32Array(Math.max(0, n));
  for (let c = 0; c < buffer.numberOfChannels; c++) { const d = buffer.getChannelData(c); for (let i = 0; i < n; i++) x[i] += d[from + i] / buffer.numberOfChannels; }
  return { x, rate: buffer.sampleRate };
}

const nameOf = (track, instruments) => track?.name || instruments[0]?.name || track?.id;
const gainOf = (track) => 20 * Math.log10(Math.max(1e-4, track?.gain ?? 1));

/** Which of these instruments are kicks. `run`: the worker. */
async function hearKinds(players, run) {
  const asked = [], keyOf = (i) => sign(`${i.id}|${i.url}|${i.sampleStart}|${i.audioBuffer?.length}`);
  for (const i of players) {
    const key = keyOf(i), shot = !known.has(key) && !asked.some((q) => q.id === key) && shotOf(i);
    if (shot) asked.push({ id: key, ...shot });
  }
  if (asked.length) for (const { id, ...kind } of await run('kinds', { sounds: asked })) known.set(id, kind);
  return (i) => {
    const kind = known.get(keyOf(i)), short = i.envelopeEnabled && !(i.sustain > 5) && i.decay > 0 && i.decay < 500, named = NAMED.test(i.name || '');
    if (!kind || i.pads || i.multiSamples?.length) return { kick: named && !i.pads, low: -20 };
    return { kick: kind.kind === 'kick' || (kind.kind === 'long' && (named || short)), low: kind.low + 20 * Math.log10(Math.max(1e-3, i.gain ?? 1)) };
  };
}

/** Does a kick play on the channel of the bass itself, or in the group that ends there? */
export async function kickInside(players, run) { return players.length > 1 && players.some(((kindOf) => (i) => kindOf(i).kick)(await hearKinds(players, run))); }

/**
 * Every channel the bass on `trackId` could make room for: [{ id, name, kick, mixed, level }]. `run`: the worker.
 * kick: is one, by ear or by name. mixed: something else plays on that channel too.
 */
export async function candidatesFor(song, trackId, run) {
  const bass = sourceOf(song, trackId), tracks = byId(song.tracks), channels = [];
  for (const track of song.tracks) {
    if (track.id === 'master' || bass.tracks.has(track.id)) continue;
    const { players, audio } = sourceOf(song, track.id);
    if (players.length || audio) channels.push({ track, players, audio });
  }
  const kindOf = await hearKinds(channels.flatMap(({ players }) => players), run);
  return channels.map(({ track, players, audio }) => {
    const kinds = players.map(kindOf), kicks = kinds.filter((k) => k.kick), named = NAMED.test(track.name || '');
    return {
      id: track.id, name: nameOf(tracks[track.id], players), audio, group: sourceOf(song, track.id).tracks.size > 1,
      kick: kicks.length > 0 || (named && !players.length), mixed: players.length > kicks.length || (audio && players.length > 0), kit: players.some((i) => i.pads?.length),
      level: Math.max(-99, ...kicks.map((k) => k.low)) + gainOf(track),
    };
  });
}

/** The channels it picks by itself: every kick that plays alone on its channel, but not one that is lost under another. */
export function pickKicks(candidates) {
  const alone = candidates.filter((c) => c.kick && !c.mixed && !c.group), top = Math.max(...alone.map((c) => c.level));
  return alone.filter((c) => c.level > top - NEAR).sort((a, b) => b.level - a.level).map((c) => c.id);
}
