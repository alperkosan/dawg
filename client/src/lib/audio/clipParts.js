/**
 * An effect that two sounds share cannot be put into one of them: a compressor does something else with both than with each
 * alone. So where a part of the song becomes audio, the effects that others play through at that time stay in the mixer.
 * The clip keeps its whole sound (that is drawn, listed, and played where the parts are not there), and beside it one sound
 * for each place it goes into: `frozenSource.parts` [{ assetId, into }], into: a mixer channel, null: past all of them.
 */
import { busesFedBy } from './mixerRoutes.js';
import { cut, keysHeardBy } from './keyTracks.js';

const NEAR = 5; // seconds: a delay still sounds, a compressor still holds
const channelOf = (clip) => clip.mixerChannelId || clip.channelId;
const effectsOf = (track) => (track?.insertEffects || track?.effects || []).filter((fx) => fx && !fx.bypass && fx.enabled !== false);

/** The channels these clips play through, buses included. */
function reached(clips, { patterns, instruments, mixerTracks }) {
  const found = new Set();
  for (const clip of clips) {
    if (clip.type === 'audio') found.add(channelOf(clip));
    else for (const [id, notes] of Object.entries(patterns[clip.patternId]?.data || {})) if (instruments[id] && notes?.some?.((note) => note && !note.isMuted)) found.add(instruments[id].mixerTrackId);
  }
  for (const id of found) {
    if (id === 'master' || !mixerTracks[id]) found.delete(id);
    else busesFedBy(mixerTracks[id]).forEach((bus) => found.add(bus)); // grows while it is read
  }
  return found;
}

/** The channels whose effects must stay in the mixer when `clips` become audio. `others`: what else is heard in the song. */
export function leftOpen(clips, others, { patterns, instruments, mixerTracks, bpm }) {
  const song = { patterns, instruments, mixerTracks }, near = (NEAR * bpm) / 60;
  const from = Math.min(...clips.map((c) => Number(c.startTime) || 0)) - near, to = Math.max(...clips.map((c) => (Number(c.startTime) || 0) + (Number(c.duration) || 4))) + near;
  const own = reached(clips, song), rest = reached(others.filter((clip) => cut(clip, from, to, bpm)), song), open = new Set();
  const listensTo = (id, sources) => effectsOf(mixerTracks[id]).some((fx) => keysHeardBy(fx).some((source) => sources.has(source)));
  for (const id of own) if ((rest.has(id) && effectsOf(mixerTracks[id]).length) || [...rest, 'master'].some((other) => listensTo(other, new Set([id])))) open.add(id);
  for (let size = -1; size !== open.size;) {
    size = open.size;
    for (const id of open) busesFedBy(mixerTracks[id]).forEach((bus) => mixerTracks[bus] && bus !== 'master' && open.add(bus));
    for (const id of own) if (listensTo(id, open)) open.add(id);
  }
  return open;
}

/** Do these clips play through an effect before they are where they go? A recording may, on its track. */
export const passesEffects = (clips, song, open = null) => clips.some((clip) => clip.type === 'audio') || [...reached(clips, song)].some((id) => !open?.has(id) && effectsOf(song.mixerTracks[id]).length > 0);

/** Every sound a clip needs, for those who keep or send them. */
export const soundIdsOf = (clip) => [clip.assetId, ...(clip.frozenSource?.sound === clip.assetId ? clip.frozenSource.parts || [] : []).map(({ assetId }) => assetId)].filter(Boolean);

/**
 * What a clip plays: itself, or its parts. As a whole it follows a fader or a channel of its own, and plays while a part or
 * its place in the mixer is missing.
 * @param {object} song `tracks` of the arrangement, `has(channel)`: is it in the mixer, `loaded(assetId)`
 */
export function playedParts(clip, { tracks = [], has, loaded }) {
  const source = clip.type === 'audio' && clip.part === undefined && (channelOf(clip) || 'master') === 'master' && !clip.audioBuffer ? clip.frozenSource : null;
  if (!source?.parts?.length || source.sound !== clip.assetId) return [clip];
  const { volume = 1, pan = 0 } = tracks.find(({ id }) => id === clip.trackId) || {};
  if (!channelOf(clip) && (Math.abs(volume - 1) > 0.001 || Math.abs(pan) > 0.001)) return [clip];
  if (!source.parts.every(({ assetId, into }) => loaded(assetId) && (into === null || has(into)))) return [clip];
  return source.parts.map(({ assetId, into }) => ({ ...clip, id: `${clip.id}>${into ?? ''}`, assetId, mixerChannelId: into ?? clip.mixerChannelId ?? null, part: into }));
}
