/**
 * Channels that are heard only by an effect. When a part of the song is rendered by itself, a compressor or a Yer aç in it
 * still has to hear the kick, which may play in another clip or belong to another stem. It gets a silent copy of that
 * channel: same notes, same instrument, same effects, and nothing of it reaches the file.
 */
import { keysOf } from './effects/make-room/settings.js';
import { busesFedBy, outputBusOf } from './mixerRoutes.js';

const mark = (id) => `key:${id}`;
const chainOf = (track) => track?.insertEffects || track?.effects || [];
const listens = (fx) => (fx.bypass ? [] : [...keysOf(fx), ...(fx.settings?.scSourceId ? [fx.settings.scSourceId] : [])]);

/** The tracks whose sound passes through `id`, itself included. */
export function playInto(tracks, id) {
  const found = new Set([id]);
  for (let grown = true; grown;) {
    grown = false;
    for (const [key, track] of Object.entries(tracks)) if (!found.has(key) && found.has(outputBusOf(track))) { found.add(key); grown = true; }
  }
  return found;
}

/** A clip between two beats, or null when nothing of it is there. */
export function cut(clip, from, to, bpm) {
  const start = Number(clip.startTime) || 0, length = Number(clip.duration) || 4, a = Math.max(start, from), b = Math.min(start + length, to), late = a - start;
  if (b - a < 1e-6) return null;
  const next = { ...clip, startTime: a, duration: b - a };
  if (clip.type === 'audio') next.sampleOffset = (Number(clip.sampleOffset || clip.offset) || 0) + ((late * 60) / bpm) * (Number(clip.playbackRate) || 1);
  else next.patternOffset = (Number(clip.patternOffset || clip.offset) || 0) + late * 4;
  if (late > 0) next.fadeIn = 0;
  if (b < start + length - 1e-6) next.fadeOut = 0;
  return next;
}

/**
 * @param {Array} clips what is rendered
 * @param {object} options { patterns, instruments, mixerTracks } by id, `around`: every clip that is heard in the song, `bpm`
 * @returns the same, with the channels that are only listened to
 */
export function withKeys(clips, { patterns, instruments, mixerTracks, around, bpm }) {
  const same = { clips, patterns, instruments, mixerTracks }, own = new Set(clips.map((clip) => clip.id ?? clip)), others = (around || []).filter((clip) => clip && !clip.muted && !own.has(clip.id ?? clip));
  if (!others.length) return same;
  const from = Math.min(...clips.map((c) => Number(c.startTime) || 0)), to = Math.max(...clips.map((c) => (Number(c.startTime) || 0) + (Number(c.duration) || 4)));
  const has = (clip, id) => patterns[clip.patternId]?.data?.[id]?.some((note) => note && !note.isMuted);
  // Only channels that sound in this render listen to anybody
  const sounding = new Set(clips.flatMap((clip) => (clip.type === 'audio' ? [clip.mixerChannelId || clip.channelId] : Object.keys(instruments).filter((id) => has(clip, id)).map((id) => instruments[id].mixerTrackId || 'master'))));
  for (const id of sounding) busesFedBy(mixerTracks[id]).forEach((bus) => sounding.add(bus)); // grows while it is read
  const tracks = { ...mixerTracks }, sources = new Set([...sounding].flatMap((id) => chainOf(mixerTracks[id]).flatMap(listens)));
  const copied = new Map(); // instrument -> track it plays into
  const groups = new Set();
  for (const source of sources) {
    if (!mixerTracks[source]) continue;
    const group = playInto(mixerTracks, source), players = Object.entries(instruments).filter(([, i]) => group.has(i.mixerTrackId || 'master')).map(([id]) => id);
    const here = (clip) => (clip.type === 'audio' ? group.has(clip.mixerChannelId || clip.channelId) : players.some((id) => has(clip, id)));
    if (!others.some((clip) => here(clip) && cut(clip, from, to, bpm))) continue; // all of it is part of this render anyway
    for (const id of group) {
      groups.add(id);
      const track = mixerTracks[id], output = id === source ? tracks[mark(id)]?.output ?? null : mark(outputBusOf(track));
      tracks[mark(id)] = { ...track, id: mark(id), output, sends: [], silent: true };
    }
    players.forEach((id) => copied.set(id, instruments[id].mixerTrackId || 'master'));
  }
  if (!groups.size) return same;
  const extra = { patterns: { ...patterns }, instruments: { ...instruments }, clips: [...clips] };
  for (const [id, track] of copied) extra.instruments[mark(id)] = { ...instruments[id], mixerTrackId: mark(track) };
  for (const clip of [...clips, ...others]) {
    const part = cut(clip, from, to, bpm);
    if (!part) continue;
    if (clip.type === 'audio') {
      const track = clip.mixerChannelId || clip.channelId;
      if (groups.has(track)) extra.clips.push({ ...part, id: mark(clip.id), mixerChannelId: mark(track) });
      continue;
    }
    const pattern = patterns[clip.patternId], data = Object.fromEntries([...copied.keys()].filter((id) => has(clip, id)).map((id) => [mark(id), pattern.data[id]]));
    if (!Object.keys(data).length) continue;
    extra.patterns[mark(clip.patternId)] = { ...pattern, id: mark(clip.patternId), data };
    extra.clips.push({ ...part, id: mark(clip.id), patternId: mark(clip.patternId) });
  }
  const turn = (id) => (groups.has(id) ? mark(id) : id);
  for (const id of Object.keys(mixerTracks)) {
    if (!chainOf(tracks[id]).some((fx) => listens(fx).some((source) => groups.has(source)))) continue;
    const effects = chainOf(tracks[id]).map((fx) => (listens(fx).some((source) => groups.has(source)) ? {
      ...fx,
      settings: { ...fx.settings, ...(fx.settings?.scSourceId && { scSourceId: turn(fx.settings.scSourceId) }), ...(fx.type === 'MakeRoom' && { kicks: keysOf(fx).map(turn) }) },
    } : fx));
    tracks[id] = { ...tracks[id], insertEffects: effects, effects: undefined };
  }
  return { ...extra, mixerTracks: tracks };
}

/** Some channels of a pattern as a file of their own, with the silent copies their effects listen to. */
export function partOf(pattern, ids) {
  const wanted = new Set(ids), entries = Object.entries(pattern.data || {}), side = (own) => ({ ...pattern, data: Object.fromEntries(entries.filter(([id]) => wanted.has(id) === own)) });
  const tracks = Array.isArray(pattern.mixerTracks) ? Object.fromEntries(pattern.mixerTracks.map((track) => [track.id, track])) : pattern.mixerTracks || {};
  const clip = (id) => ({ id, patternId: id, startTime: 0, duration: 1e6 }); // as long as anything in it
  const { clips, patterns, instruments, mixerTracks } = withKeys([clip('part')], { patterns: { part: side(true), rest: side(false) }, instruments: pattern.instruments || {}, mixerTracks: tracks, around: [clip('rest')], bpm: 120 });
  return { ...pattern, data: Object.assign({}, ...clips.map(({ patternId }) => patterns[patternId].data)), instruments, mixerTracks };
}
