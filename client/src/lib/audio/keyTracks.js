/**
 * Channels that are heard only by an effect. When a part of the song is rendered by itself, a compressor or a Dalgakıran in it
 * still has to hear the kick, which may play in another clip or belong to another stem. It gets a silent copy of that
 * channel: same notes, same instrument, same effects, and nothing of it reaches the file.
 *
 * A kick that shares its channel with other drums always gets one, of that kick alone and without the effects: the running
 * studio takes it from the same place (see mixerRoutes.js).
 */
import { keysOf, partsOf } from './effects/make-room/settings.js';
import { padAt } from './instruments/sample/pads.js';
import { toMidi } from './noteExpression.js';
import { busesFedBy, outputBusOf } from './mixerRoutes.js';

const mark = (id) => `key:${id}`;
const chainOf = (track) => track?.insertEffects || track?.effects || [];
const listens = (fx) => (fx.bypass ? [] : [...keysOf(fx), ...(fx.settings?.scSourceId ? [fx.settings.scSourceId] : [])]);

/** The whole channels an effect listens to. A kick by itself is found among the notes. */
export const keysHeardBy = (fx) => listens(fx).filter((source) => partsOf(source).instrument === null).map((source) => partsOf(source).track ?? source);

/** The tracks whose sound passes through `id`, itself included. */
export function playInto(tracks, id) {
  const found = new Set([id]);
  for (let grown = true; grown;) {
    grown = false;
    for (const [key, track] of Object.entries(tracks)) if (!found.has(key) && found.has(outputBusOf(track))) { found.add(key); grown = true; }
  }
  return found;
}

const active = (track) => chainOf(track).some((fx) => !fx.bypass);
/** What a channel still passes behind its effects: its fader and those of its groups, as a factor. */
function downstream(tracks, id) {
  let gain = 1;
  for (const seen = new Set(); id && id !== 'master' && !seen.has(id); id = outputBusOf(tracks[id])) { seen.add(id); gain *= tracks[id]?.gain ?? 1; }
  return gain;
}
const busesOf = (tracks, id) => { const list = []; for (let bus = outputBusOf(tracks[id]); bus && tracks[bus] && !list.includes(bus); bus = outputBusOf(tracks[bus])) list.push(bus); return list; };

/**
 * How the bass on a track and the kicks it makes room for meet, all as the mixer (a list or by id) has them. level: how loud the bass is there, measured where the first
 * kick has passed its fader. kicks: [{ id, track, own, gain, through, bare }], own: it plays on the channel of the bass; gain: what
 * its sound still passes; through: the groups that change its sound and that the bass does not pass. apart: the effect hears a
 * kick somewhere else than where it meets the bass.
 */
export function meeting(list, trackId, ids) {
  const tracks = Array.isArray(list) ? Object.fromEntries(list.map((track) => [track.id, track])) : list || {}, bass = [trackId, ...busesOf(tracks, trackId)];
  const kicks = ids.map((id) => { const { track, instrument, low } = partsOf(id); return { id, track, low, single: instrument !== null, own: instrument !== null && track === trackId }; });
  const [first] = kicks, unit = !first || first.own ? downstream(tracks, trackId) : downstream(tracks, first.track) / (tracks[first.track]?.gain ?? 1), level = downstream(tracks, trackId) / unit;
  const all = kicks.map((kick) => {
    const buses = kick.own ? [] : busesOf(tracks, kick.track).filter((bus) => !bass.includes(bus)), last = buses.findLastIndex((bus) => active(tracks[bus])), through = buses.slice(0, last + 1);
    return { ...kick, through, bare: !kick.own && kick.single && active(tracks[kick.track]), gain: kick.own ? level : through.length ? downstream(tracks, outputBusOf(tracks[through.at(-1)])) / unit : tracks[kick.track]?.gain ?? 1 };
  });
  return { level, kicks: all, apart: all.some((kick) => kick.bare || kick.low || kick.through.length > 0) };
}

/** Is this note played by the kick `note` of a kit? By every instrument that is no kit, too. */
export const plays = (instrument, pad, note) => pad === null || padAt(instrument?.pads, toMidi(note?.pitch ?? note?.note ?? 60))?.note === pad;

/** A clip between two beats, or null when nothing of it is there. `tempo`: the map of the song, where it moves the tempo. */
export function cut(clip, from, to, bpm, tempo = null) {
  const start = Number(clip.startTime) || 0, length = Number(clip.duration) || 4, a = Math.max(start, from), b = Math.min(start + length, to), late = a - start;
  if (b - a < 1e-6) return null;
  const next = { ...clip, startTime: a, duration: b - a };
  if (clip.type === 'audio') next.sampleOffset = (Number(clip.sampleOffset || clip.offset) || 0) + (tempo ? tempo.secondsBetween(start, a) : (late * 60) / bpm) * (Number(clip.playbackRate) || 1);
  else next.patternOffset = (Number(clip.patternOffset || clip.offset) || 0) + late * 4;
  if (late > 0) next.fadeIn = 0;
  if (b < start + length - 1e-6) next.fadeOut = 0;
  return next;
}

/**
 * @param {Array} clips what is rendered
 * @param {object} options { patterns, instruments, mixerTracks } by id, `around`: every clip that is heard in the song, `bpm`, `tempo`: its map, where it moves
 * @returns the same, with the channels that are only listened to
 */
export function withKeys(clips, { patterns, instruments, mixerTracks, around, bpm, tempo = null }) {
  const same = { clips, patterns, instruments, mixerTracks }, own = new Set(clips.map((clip) => clip.id ?? clip)), others = (around || []).filter((clip) => clip && !clip.muted && !own.has(clip.id ?? clip));
  const alone = (id) => partsOf(id).instrument !== null && !mixerTracks[id] && mixerTracks[partsOf(id).track] && instruments[partsOf(id).instrument];
  if (!others.length && !Object.values(mixerTracks).some((track) => chainOf(track).some((fx) => keysOf(fx).some(alone)))) return same;
  const from = Math.min(...clips.map((c) => Number(c.startTime) || 0)), to = Math.max(...clips.map((c) => (Number(c.startTime) || 0) + (Number(c.duration) || 4)));
  const has = (clip, id) => patterns[clip.patternId]?.data?.[id]?.some((note) => note && !note.isMuted);
  // Only channels that sound in this render listen to anybody
  const sounding = new Set(clips.flatMap((clip) => (clip.type === 'audio' ? [clip.mixerChannelId || clip.channelId] : Object.keys(instruments).filter((id) => has(clip, id)).map((id) => instruments[id].mixerTrackId || 'master'))));
  for (const id of sounding) busesFedBy(mixerTracks[id]).forEach((bus) => sounding.add(bus)); // grows while it is read
  const tracks = { ...mixerTracks }, channel = (source) => (partsOf(source).low ? partsOf(source).track : source), sources = new Set([...sounding].flatMap((id) => chainOf(mixerTracks[id]).flatMap(listens).map(channel)));
  const copied = new Map(); // instrument -> track it plays into
  const groups = new Set();
  const extra = { patterns: { ...patterns }, instruments: { ...instruments }, clips: [...clips] };
  /** The notes some instruments of `list` play, once more, for their copies. `copies`: [[id, id of the copy, note => belongs to it]] */
  const again = (list, copies, name) => {
    for (const clip of list) {
      const part = clip.type !== 'audio' && patterns[clip.patternId] && cut(clip, from, to, bpm);
      if (!part) continue;
      const pattern = patterns[clip.patternId], data = Object.fromEntries(copies.map(([id, copy, own]) => [copy, (pattern.data?.[id] || []).filter((note) => note && !note.isMuted && own(note))]).filter(([, notes]) => notes.length));
      if (!Object.keys(data).length) continue;
      extra.patterns[`${name}${clip.patternId}`] = { ...pattern, id: `${name}${clip.patternId}`, data };
      extra.clips.push({ ...part, id: `${name}${clip.id}`, patternId: `${name}${clip.patternId}` });
    }
  };
  const singles = new Map(); // one kick of a channel, as its listener names it -> its copies
  for (const id of sounding) for (const source of chainOf(mixerTracks[id]).flatMap((fx) => (fx.bypass ? [] : keysOf(fx))).filter(alone)) {
    const { track, instrument, note } = partsOf(source), own = track === id, loud = own && meeting(mixerTracks, id, chainOf(mixerTracks[id]).flatMap(keysOf)).kicks.find((kick) => kick.id === source).gain, place = `${id} ${source}`, copies = [];
    if (singles.has(place)) continue;
    // What is rendered here of the listener's own channel has to be taken out of it; the rest of the song is only listened to
    for (const [name, list, inside] of own ? [[`own:${source}`, clips, true], [mark(source), others, false]] : [[mark(source), [...clips, ...others], false]]) {
      if (!list.some((clip) => clip.type !== 'audio' && cut(clip, from, to, bpm) && patterns[clip.patternId]?.data?.[instrument]?.some((n) => n && !n.isMuted && plays(instruments[instrument], note, n)))) continue;
      copies.push(name);
      if (tracks[name]) continue;
      const { insertEffects, effects, ...channel } = mixerTracks[track]; // eslint-disable-line no-unused-vars
      tracks[name] = { ...channel, id: name, output: null, sends: [], silent: true, ...(own ? { gain: inside ? 1 : loud, volume: undefined, pan: 0, mono: false, mute: false, muted: false } : { follows: track }) };
      extra.instruments[name] = { ...instruments[instrument], mixerTrackId: name, chokeGroup: null };
      again(list, [[instrument, name, (n) => plays(instruments[instrument], note, n)]], `${name}:`);
    }
    singles.set(place, copies);
  }
  for (const source of others.length ? sources : []) {
    if (!mixerTracks[source]) continue;
    const group = playInto(mixerTracks, source), players = Object.entries(instruments).filter(([, i]) => group.has(i.mixerTrackId || 'master')).map(([id]) => id);
    const here = (clip) => (clip.type === 'audio' ? group.has(clip.mixerChannelId || clip.channelId) : players.some((id) => has(clip, id)));
    if (!others.some((clip) => here(clip) && cut(clip, from, to, bpm))) continue; // all of it is part of this render anyway
    for (const id of group) {
      groups.add(id);
      const track = mixerTracks[id], output = id === source ? tracks[mark(id)]?.output ?? null : mark(outputBusOf(track));
      tracks[mark(id)] = { ...track, id: mark(id), output, sends: [], silent: true, follows: id };
    }
    players.forEach((id) => copied.set(id, instruments[id].mixerTrackId || 'master'));
  }
  if (!groups.size && !singles.size) return same;
  for (const [id, track] of copied) extra.instruments[mark(id)] = { ...instruments[id], mixerTrackId: mark(track) };
  for (const clip of [...clips, ...others]) {
    const track = clip.type === 'audio' && (clip.mixerChannelId || clip.channelId), part = track && groups.has(track) && cut(clip, from, to, bpm, tempo);
    if (part) extra.clips.push({ ...part, id: mark(clip.id), mixerChannelId: mark(track) });
  }
  again([...clips, ...others], [...copied.keys()].map((id) => [id, mark(id), () => true]), 'key:');
  const turn = (id) => (groups.has(channel(id)) ? mark(id) : id);
  for (const id of Object.keys(mixerTracks)) {
    const kicks = (fx) => keysOf(fx).flatMap((source) => singles.get(`${id} ${source}`) || (alone(source) ? [] : turn(source))), heard = (source) => groups.has(channel(source)) || singles.has(`${id} ${source}`);
    if (!chainOf(tracks[id]).some((fx) => listens(fx).some(heard))) continue;
    const effects = chainOf(tracks[id]).map((fx) => (listens(fx).some(heard) ? {
      ...fx,
      settings: { ...fx.settings, ...(fx.settings?.scSourceId && { scSourceId: turn(fx.settings.scSourceId) }), ...(fx.type === 'MakeRoom' && { kicks: kicks(fx), found: kicks(fx) }) },
    } : fx));
    tracks[id] = { ...tracks[id], insertEffects: effects, effects: undefined };
  }
  return { ...extra, mixerTracks: tracks };
}

/** A pattern with the silent copies its effects need. */
export const complete = (pattern) => partOf(pattern, Object.keys(pattern.data || {}));

/** Some channels of a pattern as a file of their own, with the silent copies their effects listen to. */
export function partOf(pattern, ids) {
  const wanted = new Set(ids), entries = Object.entries(pattern.data || {}), side = (own) => ({ ...pattern, data: Object.fromEntries(entries.filter(([id]) => wanted.has(id) === own)) });
  const tracks = Array.isArray(pattern.mixerTracks) ? Object.fromEntries(pattern.mixerTracks.map((track) => [track.id, track])) : pattern.mixerTracks || {};
  const clip = (id) => ({ id, patternId: id, startTime: 0, duration: 1e6 }); // as long as anything in it
  const { clips, patterns, instruments, mixerTracks } = withKeys([clip('part')], { patterns: { part: side(true), rest: side(false) }, instruments: pattern.instruments || {}, mixerTracks: tracks, around: [clip('rest')], bpm: 120 });
  return { ...pattern, data: Object.assign({}, ...clips.map(({ patternId }) => patterns[patternId].data)), instruments, mixerTracks };
}
