/**
 * The song as it arrives at a Limiter, before anybody presses play: rendered in the background by the same renderer, over the
 * same tempo map and with the same automation as an export, up to the place where the Limiter stands.
 *
 * Mute counts, solo does not: it chooses what is heard for a moment, not how the song sounds.
 */
import { patternSteps } from '@/lib/automation/automationValues';
import { automationPlan, isAutomation, laneValueAt } from '@/lib/automation/songAutomation';
import { TEMPO_TARGET_ID, tempoMapOf } from '@/lib/automation/tempoMap';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { audioAssetManager } from '../../AudioAssetManager.js';
import { buildLiveConsolidationSnapshot } from '../../ConsolidationService.js';
import { heardPatterns } from '../../swing.js';
import { padAt } from '../../instruments/sample/pads.js';
import { playInto } from '../../keyTracks.js';
import { inParts } from '../../padRoutes.js';
import { toMidi } from '../../noteExpression.js';
import { before, sign, wordsOf } from '../bugu/raw.js';

export const RATE = 44100; // of an export
const SHORTEST = 1; // seconds
const EVERY = 128; // samples between two values of a setting the song moves
const KINDS = [['kick', /kick|\bbd\b|bass ?drum|\bkik\b/i], ['snare', /snare|trampet|\bsd\b/i], ['clap', /\bclap|alkış/i]];

const trackOf = (clip) => clip.mixerChannelId || clip.channelId;
const byId = (list) => Object.fromEntries(list.map((item) => [item.id, item]));
const timeOf = (note) => Number(note.startTime ?? note.time ?? note.step ?? 0) / 4;
const isOpen = (track) => !track.mute;
const buffers = new WeakMap();
let count = 0;
const voiceOf = (instrument) => { const { audioBuffer: buffer } = instrument; if (buffer && typeof buffer === 'object' && !buffers.has(buffer)) buffers.set(buffer, ++count); return `${wordsOf(instrument)}${buffer ? buffers.get(buffer) : ''}`; };

/** The project as it stands: what plays, over which time, and what moves in it. `line`: 'song', or the pattern that is all there is yet. */
export function songNow() {
  const { patterns, activePatternId, arrangementClips = [], arrangementTracks = [] } = useArrangementStore.getState(), closed = new Set(arrangementTracks.filter((t) => t.muted).map((t) => t.id)), { mutedChannels } = useMixerStore.getState();
  const arranged = arrangementClips.some((clip) => !isAutomation(clip)), open = patterns[activePatternId];
  const clips = arranged ? arrangementClips.filter((clip) => clip && !clip.muted && !closed.has(clip.trackId) && !isAutomation(clip) && (clip.type === 'audio' || patterns[clip.patternId]))
    : open ? [{ id: 'open', type: 'pattern', patternId: activePatternId, startTime: 0, duration: patternSteps(open) / 4 }] : [];
  const snapshot = buildLiveConsolidationSnapshot(), { mixerTracks } = snapshot, bpm = usePlaybackStore.getState().bpm || 120, plan = arranged ? automationPlan(arrangementClips, arrangementTracks) : new Map();
  Object.values(mixerTracks).forEach((track) => { track.mute = mutedChannels.has(track.id); });
  const { instruments, patterns: played } = inParts({ instruments: snapshot.instruments, patterns }, (id) => Boolean(mixerTracks[id]));
  return { line: arranged ? 'song' : activePatternId, clips, patterns: heardPatterns(played, instruments), instruments: Object.values(instruments), tracks: mixerTracks, bpm, plan, map: tempoMapOf(plan, bpm), beats: Math.max(0, ...clips.map((clip) => (Number(clip.startTime) || 0) + (Number(clip.duration) || 4))) };
}

/** The part of the song that reaches the Limiter: the options of the renderer, and what tells two of them apart */
export function partFor(song, [trackId, effectId], { quieter = null } = {}) {
  const tracks = Object.fromEntries(Object.entries(song.tracks).map(([id, track]) => [id, quieter === id ? { ...track, gain: (track.gain ?? 1) * 10 ** (-3 / 20), volume: undefined } : track])), own = tracks[trackId], master = trackId === 'master', chain = before(own, effectId);
  const bare = { ...own, insertEffects: chain, effects: undefined, gain: 1, volume: undefined, pan: 0, mono: false, mute: false, muted: false, sends: [], output: 'master' };
  let mixerTracks, players = song.instruments, clips = song.clips, around;
  const patterns = { ...song.patterns };
  if (master) mixerTracks = { ...tracks, master: bare };
  else {
    const group = playInto(tracks, trackId), senders = new Set(), sendsIn = (track) => (track.sends || []).some((send) => send.level > 0 && group.has(send.busId));
    for (const [id, track] of Object.entries(tracks)) if (!group.has(id) && id !== 'master' && sendsIn(track)) playInto(tracks, id).forEach((from) => senders.add(from));
    mixerTracks = Object.fromEntries([...group].map((id) => [id, tracks[id]]));
    // Who only sends something here is played as well, but its own way out is closed
    for (const id of senders) if (!group.has(id)) mixerTracks[id] = { ...tracks[id], ...(senders.has(tracks[id].output) ? null : { output: null, silent: true }), sends: (tracks[id].sends || []).filter((send) => group.has(send.busId) || senders.has(send.busId)) };
    mixerTracks[trackId] = bare;
    const heard = new Set(Object.keys(mixerTracks));
    players = song.instruments.filter((i) => heard.has(i.mixerTrackId || 'master'));
    clips = song.clips.filter((clip) => (clip.type === 'audio' ? heard.has(trackOf(clip)) : players.some((i) => song.patterns[clip.patternId]?.data?.[i.id]?.length)));
    // A compressor in front that is pushed down by another channel has to hear it here too
    const keys = Object.values(mixerTracks).flatMap((t) => (t.insertEffects || []).filter((fx) => !fx.bypass && fx.settings?.scSourceId).map((fx) => fx.settings.scSourceId)).filter((id) => tracks[id] && !heard.has(id));
    if (keys.length) {
      const names = new Set(players.map((i) => i.id));
      for (const clip of clips) if (clip.patternId) patterns[clip.patternId] = { ...song.patterns[clip.patternId], data: Object.fromEntries(Object.entries(song.patterns[clip.patternId].data || {}).filter(([id]) => names.has(id))) };
      around = song.clips.map((clip) => { if (clip.patternId) patterns[`around:${clip.patternId}`] = song.patterns[clip.patternId]; return { ...clip, id: `around:${clip.id}`, ...(clip.patternId && { patternId: `around:${clip.patternId}` }) }; });
      for (const id of keys) for (const t of playInto(tracks, id)) mixerTracks[t] ||= tracks[t];
      players = [...players, ...song.instruments.filter((i) => mixerTracks[i.mixerTrackId] && !names.has(i.id))];
    }
  }
  // Its own fader and what stands behind it move nothing here
  const inFront = new Set(chain.map((fx) => fx.id)), automation = new Map([...song.plan].filter(([, { target }]) => (target.kind === 'instrument' ? players.some((i) => i.id === target.instrumentId) : target.kind === 'song' ? true : target.channelId !== trackId ? Boolean(mixerTracks[target.channelId]) : target.kind === 'effect' && inFront.has(target.effectId))));
  const name = sign([
    RATE, song.line, song.bpm, ...clips.map((c) => wordsOf(c)), ...[...new Set(clips.map((c) => c.patternId).filter(Boolean))].map((id) => `${id}${wordsOf(patterns[id].data)}${JSON.stringify(patterns[id].settings || patterns[id].length || '')}`), around ? wordsOf(around) : '',
    ...Object.values(mixerTracks).map((t) => JSON.stringify([t.id, t.gain, t.pan, t.mono, t.mute, t.output, t.sends, (t.insertEffects || []).filter((fx) => !fx.bypass).map((fx) => [fx.type, fx.settings])])), ...players.map(voiceOf), ...[...automation.values()].map(({ id, clips: list }) => id + JSON.stringify(list.map(({ startTime, duration, offset, points }) => [startTime, duration, offset, points]))),
  ].join('\n'));
  return { name, clips, options: { patterns, instruments: byId(players), mixerTracks, around, bpm: song.bpm, automation }, master, players };
}

/** Is there a sound that has not arrived yet? */
export const isLoading = ({ clips, players }) => clips.some((c) => c.type === 'audio' && c.assetId && !c.audioBuffer && !audioAssetManager.getAsset(c.assetId)?.buffer) || players.some((i) => i.type === 'sample' && i.url && !i.audioBuffer && !i.multiSamples?.length);
/** Does anything play here at all? */
export const isSilent = ({ clips, players, options, master }) => !clips.some((clip) => clip.type === 'audio' || players.some((i) => (master || options.mixerTracks[i.mixerTrackId || 'master']) && isOpen(options.mixerTracks[i.mixerTrackId] || {}) && options.patterns[clip.patternId]?.data?.[i.id]?.some((note) => note && !note.isMuted)));
export const secondsOf = (song) => song.map.secondsBetween(0, song.beats);
export const isShort = (song) => secondsOf(song) < SHORTEST;
// Nobody asked for this render, so it stays well inside the budget of an export (RENDER_CONFIG): ten minutes are 200 MB.
export const isLong = (song) => secondsOf(song) > 600;

/** [left, right], from the first beat of the song to the end of its last tail */
export async function render(song, part, onShare = null) {
  const { getRenderEngine } = await import('../../RenderEngine.js');
  const { audioBuffer } = await getRenderEngine().renderClipsToAudio(part.clips, { ...part.options, sampleRate: RATE, includeTrackEffects: true, includeMasterEffects: part.master, applyMasterVolume: false, tailMode: 'leave', rangeStartBeats: 0, onProgress: onShare && (({ progress }) => onShare(progress)) });
  return [0, 1].map((side) => audioBuffer.getChannelData(Math.min(side, audioBuffer.numberOfChannels - 1)));
}

/** The drum hits on the way to the Limiter: [{ at (sample), kind, track }]. Two layers of one kick are one hit. */
export function hitsOf(song, { clips, options, players }) {
  const found = [];
  for (const clip of clips) {
    const pattern = clip.patternId && options.patterns[clip.patternId], length = pattern ? patternSteps(pattern) / 4 : 0, from = (Number(clip.patternOffset || clip.offset) || 0) / 4, start = Number(clip.startTime) || 0;
    if (!length) continue;
    for (const player of players) {
      if (options.mixerTracks[player.mixerTrackId]?.mute || player.muted || player.isMuted || (player.multiSamples?.length && !player.pads?.length)) continue;
      for (const note of pattern.data?.[player.id] || []) {
        if (!note || note.isMuted) continue;
        const pad = player.pads?.length ? padAt(player.pads, toMidi(note.pitch ?? note.note ?? 60)) : null, kind = !pad?.muted && KINDS.find(([, name]) => name.test((pad || player).name || ''))?.[0];
        if (!kind) continue;
        for (let beat = timeOf(note) - from; beat < clip.duration - 1e-6; beat += length) if (beat >= -1e-6) found.push({ at: Math.round(song.map.secondsBetween(0, start + beat) * RATE), kind, track: player.mixerTrackId || 'master' });
      }
    }
  }
  const last = {};
  return found.sort((a, b) => a.at - b.at).filter((hit) => { if (hit.at - (last[hit.kind] ?? -1e9) < 0.03 * RATE) return false; last[hit.kind] = hit.at; return true; });
}

/** The bars of the song: [{ no, beat, at (sample), beats: [samples of the beats inside] }], with its tempo wherever it goes. The one place that knows. */
export function barsOf({ map, beats }, bar = 4) {
  const at = (beat) => Math.round(map.secondsBetween(0, beat) * RATE);
  return Array.from({ length: Math.max(1, Math.ceil(beats / bar - 0.01)) }, (_, i) => ({ no: i + 1, beat: i * bar, at: at(i * bar), beats: Array.from({ length: bar - 1 }, (__, k) => at(i * bar + k + 1)) }));
}

/** What the song moves on this Limiter itself: { [setting]: { every, values } } for the engine, or null */
export function movesOf(song, [trackId, effectId], settings, length) {
  const lanes = [...song.plan.values()].filter(({ target }) => target.kind === 'effect' && target.channelId === trackId && target.effectId === effectId && TEMPO_TARGET_ID !== target.key);
  if (!lanes.length) return null;
  const n = Math.ceil(length / EVERY);
  return Object.fromEntries(lanes.map((lane) => [lane.target.key, { every: EVERY, values: Float32Array.from({ length: n }, (_, i) => laneValueAt(lane, song.map.beatAfter(0, (i * EVERY) / RATE)) ?? Number(settings[lane.target.key]?.value ?? settings[lane.target.key] ?? 0)) }]));
}
