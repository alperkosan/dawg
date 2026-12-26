/**
 * What a Yer aç cannot do by itself: a shorter kick, a louder bass, another kick. It is made and measured in the
 * background with the channel's own sound and effects, so that a press only has to put it in place, as one step to undo.
 */
import commandManager from '@/lib/commands/CommandManager';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { SampleLoader } from '../../instruments/loaders/SampleLoader.js';
import { openWorkshop } from '../workshop.js';
import { sourceOf, soundOf } from './material.js';

// Workers of its own: what is measured under a moving hand must not wait for this. A few of them, never most of the machine
const helpers = Array.from({ length: Math.min(3, Math.max(1, Math.floor((globalThis.navigator?.hardwareConcurrency || 4) / 4))) }, () => openWorkshop('/worklets/make-room/make-room.worker.js'));
let windows = 0, searches = 0;
/** While a window is open. Closing the last one ends what is still being worked on. */
export function openHelp() { windows++; return () => { if (--windows === 0) helpers.forEach((helper) => helper.stop()); }; }
const ask = (helper, task, data) => (windows ? helper.run(task, data) : Promise.reject(new Error('closed'))); // nothing starts again behind a closed window
const help = (task, data) => ask(helpers.reduce((a, b) => (b.waiting < a.waiting ? b : a)), task, data);
const everybody = (task, data) => Promise.all(helpers.map((helper, i) => ask(helper, task, typeof data === 'function' ? data(i) : data)));

const ENOUGH = 20; // seconds of the song that tell which kicks suit
const DECAYS = [400, 330, 270, 230, 180, 140]; // ms of a straight decay, longest first: as little as needed
const SLOT = 3; // beats at 120 between two kicks that are tried
const KITS = [['boom-bap', 'Boom bap', 4], ['lofi', 'Lo-fi', 3], ['house', 'House', 2], ['techno', 'Techno', 2], ['trap', 'Trap', 2]];
const DRUMS = '/audio/samples/drums';
/** The kicks that come with the studio: [{ id (its file), name }]. */
export const POOL = [
  { id: `${DRUMS}/kick.wav`, name: 'Punch' }, { id: `${DRUMS}/live/Live_Kick.flac`, name: 'Live' }, { id: `${DRUMS}/live/Live_Kick_Soft.flac`, name: 'Live soft' },
  { id: `${DRUMS}/trap/Trap_808_Kick.flac`, name: 'Trap 808' }, { id: `${DRUMS}/trap/Trap_Punch_Kick.flac`, name: 'Trap punch' },
  ...KITS.flatMap(([kit, name, layers]) => ['Kick', 'Kick_mix'].flatMap((file) => Array.from({ length: layers }, (_, i) => ({ id: `${DRUMS}/kits/${kit}/${file}_v${i + 1}_1.flac`, name: `${name} ${file === 'Kick' ? i + 1 : i + 1 + layers}` })))),
];

/** One recording on one channel: only there a kick can be shortened or changed for another. */
const single = (i) => i.type === 'sample' && i.audioBuffer && !i.pads?.length && !i.multiSamples?.length && !i.slices?.length && !i.loop && !i.back;
/** Can the tail of what hits here be cut? Not that of a synth, a kit or a multisample. */
export const canShorten = ({ song, tracks }) => tracks.some((id) => sourceOf(song, id).players.some(single));
const short = (i, decay) => i.envelopeEnabled && i.sustain === 0 && i.decay > 0 && i.decay <= decay;

/** The kick channel and its recording that could be changed: the loudest of those that are listened to. */
export function changeable({ song, tracks }) {
  for (const id of tracks) {
    const { players, audio } = sourceOf(song, id), i = players[0];
    if (players.length === 1 && !audio && single(i)) return { trackId: id, instrument: i };
  }
  return null;
}

const mix = (effect, song, tracks, sounds) => {
  const gains = tracks.map((id) => song.tracks.find((t) => t.id === id).gain ?? 1);
  return sounds[0].map((_, i) => sounds.reduce((t, x, k) => t + (x[i] || 0) * gains[k], 0));
};

/** The longest decay that lets the bass through: { [instrumentId]: envelope }, or null when none does or it is no sampler. */
export async function shorterKick(effect) {
  const { place: { song, laid, tracks }, take } = effect.status, { rate } = take, players = tracks.map((id) => sourceOf(song, id).players);
  if (!take.found.advice.shorten || !players.flat().some(single)) return null;
  const louder = 10 ** ((take.found.advice.raise?.by || 0) / 20), bass = take.bass.map((v) => v * louder);
  let best = null;
  for (const decay of DECAYS) {
    const change = Object.fromEntries(players.flat().filter((i) => single(i) && !short(i, decay)).map((i) => [i.id, { envelopeEnabled: true, attack: 0, decay, sustain: 0, release: 30 }]));
    if (!Object.keys(change).length) continue;
    const kick = mix(effect, song, tracks, await Promise.all(tracks.map((id) => soundOf(song, id, null, laid, rate, change))));
    const { found } = await help('tried', { rate, bass, kick });
    if (effect.gone) return null;
    best = change;
    if (!found.advice.shorten) break;
  }
  return best;
}

const recordingOf = (url) => SampleLoader.load(url, AudioEngineGlobal.get().audioContext);

/** How differently two kicks are coloured, whatever their loudness: dB between their bands. */
const apart = (a, b) => { const d = a.map((v, i) => v - b[i]), m = d.reduce((t, v) => t + v, 0) / d.length; return Math.sqrt(d.reduce((t, v) => t + (v - m) ** 2, 0) / d.length); };

/**
 * Up to three kicks of the studio that suit this bass, closest in colour to the one it has, with everything the window and
 * the ear need to try them: [{ id, name, change, take, settings }]. `tell`: called with those there are so far.
 */
export async function suitingKicks(effect, tell = () => {}) {
  const { place, take } = effect.status, target = changeable(place), gone = () => effect.gone || effect.status.take !== take;
  if (!target || !take.both.length) return [];
  const { song, laid, tracks } = place, { rate } = take, { trackId, instrument } = target;
  const loaded = (await Promise.all(POOL.filter((k) => k.id !== instrument.url).map(async (kick) => ({ ...kick, buffer: await recordingOf(kick.id).catch(() => null) })))).filter((kick) => kick.buffer);
  const own = { id: 'own', url: instrument.url, buffer: instrument.audioBuffer, own: true }, all = [own, ...loaded];
  const firstNote = Object.values(song.patterns).flatMap((p) => p.data?.[instrument.id] || []).find((n) => n && !n.isMuted) || { pitch: 60 };
  // Every one of them hits once, through the channel as it is
  const players = all.map((kick, i) => ({ ...instrument, id: `pool:${i}`, url: kick.url || kick.id, audioBuffer: kick.buffer, ...(!kick.own && { sampleStart: 0, sampleEnd: 1, reverse: false }) }));
  const data = Object.fromEntries(players.map(({ id }, i) => [id, [{ id, time: i * SLOT * 4, length: SLOT * 4, pitch: firstNote.pitch ?? firstNote.note, velocity: 110 }]])), beats = SLOT * all.length;
  const range = { ...song, bpm: 120, patterns: { pool: { id: 'pool', length: beats * 4, data } }, openId: 'pool', instruments: players, clips: [] };
  const shots = await soundOf(range, trackId, null, { clips: [{ id: 'pool', type: 'pattern', patternId: 'pool', startTime: 0, duration: beats }], beats }, rate);
  if (gone()) return [];
  const slot = Math.round((SLOT * rate) / 2), cutOut = (i) => shots.slice(i * slot, i * slot + Math.round(rate * 1.2)), k = tracks.indexOf(trackId), { hits, gains } = effect.parts;
  const others = tracks.length > 1 ? take.kick.map((v, i) => v - (hits[k][i] || 0) * gains[k]) : null, some = (x) => x && x.slice(0, ENOUGH * rate), id = `${take.id} ${++searches}`;
  const least = Math.max(0.8, (take.found.facts.cleanNow ?? 0) + 0.1), ready = [];

  /** The whole song with it, as it will really sound. Null when that is not as good as the part that was tried. */
  const finish = async ({ kick, gain }) => {
    const change = { url: kick.id, audioBuffer: kick.buffer, assetId: null, gain: +((instrument.gain ?? 1) * gain).toFixed(3), sampleStart: 0, sampleEnd: 1, reverse: false };
    const x = await soundOf(song, trackId, null, laid, rate, { [instrument.id]: change });
    const sum = x.map((v, i) => v * gains[k] + (others ? others[i] : 0)), { found } = await help('tried', { rate, bass: take.bass, kick: sum });
    if (gone() || !((found.facts.cleanNow ?? 0) >= least)) return null;
    const tried = await effect.takeOf({ bass: take.bass, kick: sum, found }, take);
    return { id: kick.id, name: kick.name, instrumentId: instrument.id, trackId, change, take: tried, settings: found.settings };
  };

  try {
    const [{ colour, hits: there }] = await everybody('search', { id, rate, bass: some(take.bass), ownShot: cutOut(0), shots: loaded.map((kick, i) => ({ id: kick.id, x: cutOut(i + 1) })), own: some(hits[k]).map((v) => v * gains[k]), rest: some(others) });
    if (!there) return [];
    const ranked = (await everybody('rank', (i) => ({ id, kicks: loaded.filter((_, n) => n % helpers.length === i).map((kick) => kick.id) }))).flat().filter((one) => one.colour);
    const list = loaded.map((kick) => ({ kick, ...ranked.find((one) => one.id === kick.id) })).filter((one) => one.colour).map((one) => ({ ...one, far: apart(one.colour, colour) })).sort((a, b) => a.far - b.far);
    const fits = (one) => ready.every((other) => apart(other.colour, one.colour) > 1.5), judge = (one) => { one.clear ||= help('judge', { id, kick: one.id, least }); one.clear.catch(() => {}); return one.clear; };
    for (const [n, one] of list.entries()) { // the closest first; the helpers are always a few ahead
      if (gone() || ready.length === 3) break;
      if (!fits(one)) continue;
      list.slice(n).filter(fits).slice(0, helpers.length + 1).forEach(judge);
      if ((await judge(one)) < least) continue;
      const found = await finish(one);
      if (!found) continue;
      ready.push({ ...found, colour: one.colour });
      if (!gone()) tell([...ready]);
    }
  } finally { if (windows) everybody('endSearch', { id }).catch(() => {}); }
  return gone() ? [] : ready;
}

/** Puts a sound into the running channel, without a word to the project. */
export function putKick(instrumentId, { audioBuffer, ...values }) {
  const running = AudioEngineGlobal.get()?.instruments?.get(instrumentId);
  if (!running?.setBuffer) return;
  running.data = { ...running.data, ...values }; // its own copy: it may still be the very object the project keeps
  running.setBuffer(audioBuffer);
}

// ---- one press, one step

const now = (store, id) => store.getState().instruments.find((i) => i.id === id);
const pick = (object, names) => Object.fromEntries(names.map((name) => [name, object?.[name]]));

/** Every step a Yer aç makes, its own or on another channel, goes on the same list as the notes. */
export function step(effectId, does, apply, undo) {
  const command = { room: effectId, does, execute: apply, undo, getDescription: () => 'Yer aç' };
  commandManager.execute(command);
  return command;
}
export const lastStep = (effectId) => commandManager.history.filter((c) => c.room === effectId).at(-1);
/** Takes back the last step of this effect, also when something else was edited after it. */
export function takeBack(effectId, from = 'history', to = 'redoStack') {
  const list = commandManager[from], at = list.findLastIndex((c) => c.room === effectId);
  if (at < 0) return false;
  const [command] = list.splice(at, 1);
  if (from === 'history') command.undo(); else command.execute();
  commandManager[to].push(command);
  return true;
}
export const bringBack = (effectId) => takeBack(effectId, 'redoStack', 'history');

export function shortenKick(effectId, change) {
  const ids = Object.keys(change), before = Object.fromEntries(ids.map((id) => [id, pick(now(useInstrumentsStore, id), Object.keys(change[id]))]));
  const set = (values) => ids.forEach((id) => now(useInstrumentsStore, id) && useInstrumentsStore.getState().updateInstrument(id, values[id]));
  // A channel that never had an envelope has no values to go back to: switched off, they do not matter
  for (const id of ids) before[id] = { envelopeEnabled: Boolean(before[id].envelopeEnabled), attack: before[id].attack ?? 0, decay: before[id].decay ?? 0, sustain: before[id].sustain ?? 100, release: before[id].release ?? 50 };
  return step(effectId, 'kick', () => set(change), () => set(before));
}

/** `before`: the sound the channel had, in the same words as `change`. */
export function changeKick(effectId, { instrumentId, change }, before) {
  const set = (values) => { if (!now(useInstrumentsStore, instrumentId)) return; useInstrumentsStore.getState().updateInstrument(instrumentId, values); putKick(instrumentId, values); };
  return step(effectId, 'sound', () => set(change), () => set(before));
}

export function moveFader(effectId, trackId, by) {
  const track = () => useMixerStore.getState().mixerTracks.find((t) => t.id === trackId), before = track()?.volume ?? 0, after = Math.round(Math.min(12, before + by) * 10) / 10;
  const set = (value) => track() && useMixerStore.getState().handleMixerParamChange(trackId, 'volume', value);
  return step(effectId, 'fader', () => set(after), () => set(before));
}

export function switchOff(effectId, trackId, otherId) {
  const there = () => useMixerStore.getState().mixerTracks.find((t) => t.id === trackId)?.insertEffects.some((fx) => fx.id === otherId);
  const set = (bypass) => there() && useMixerStore.getState().handleMixerEffectChange(trackId, otherId, 'bypass', bypass);
  return step(effectId, 'compressor', () => set(true), () => set(false));
}
