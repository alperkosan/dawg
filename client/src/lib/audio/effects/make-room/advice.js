/**
 * What a Dalgakıran cannot do by itself: a shorter kick, a louder bass, another kick. It is made and measured in the
 * background with the channel's own sound and effects, so that a press only has to put it in place, as one step to undo.
 */
import commandManager from '@/lib/commands/CommandManager';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { EffectService } from '@/lib/services/EffectService';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { SampleLoader } from '../../instruments/loaders/SampleLoader.js';
import { openWorkshop } from '../workshop.js';
import { DRUM_SOUNDS, padRecordings } from '@/config/drumKits';
import { plays } from '../../keyTracks.js';
import { kicksOf, sourceOf, soundOf, together } from './material.js';
import { partsOf } from './settings.js';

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

/** The same for a pad of a kit: the kicks of all kits. */
const PADS = DRUM_SOUNDS.filter(({ name }) => name === 'Kick').map((pad) => ({ id: pad.sound, name: pad.kit, sound: pad.sound }));

/** One recording on one channel: such a kick can be shortened or changed for another, and so can a pad of a kit. */
const single = (i) => i.type === 'sample' && i.audioBuffer && !i.pads?.length && !i.multiSamples?.length && !i.slices?.length && !i.loop && !i.back;
/** The samplers and pads a kick is made of: [{ instrument, pad }], without synths and multisamples. */
function drumsOf(song, id) {
  const source = sourceOf(song, id), notes = Object.values(song.patterns);
  return source.players.flatMap((instrument) => (instrument.pads?.length
    ? instrument.pads.filter((pad) => notes.some((p) => p.data?.[instrument.id]?.some((n) => n && !n.isMuted && source.plays(instrument, n) && plays(instrument, pad.note, n)))).map((pad) => ({ instrument, pad }))
    : single(instrument) ? [{ instrument, pad: null }] : []));
}
/** Can the tail of what hits here be cut? Not that of a synth or a multisample. */
export const canShorten = ({ song, kicks }) => kicks.some((id) => drumsOf(song, id).length);
const short = (i, decay) => i.envelopeEnabled && i.sustain === 0 && i.decay > 0 && i.decay <= decay;
/** Straight decays for these drums: { [instrument]: values }. Every other pad stays as it is. */
function shortened(drums, decay) {
  const change = {};
  for (const { instrument: i, pad } of drums) {
    if (pad ? pad.decay <= decay : short(i, decay)) continue;
    change[i.id] = pad ? { pads: (change[i.id]?.pads || i.pads).map((p) => (p.note === pad.note ? { ...p, decay } : p)) } : { envelopeEnabled: true, attack: 0, decay, sustain: 0, release: 30 };
  }
  return change;
}

/** The kick whose recording could be changed: the loudest of those that are listened to. { id, trackId, instrument, pad } */
export function changeable({ song, kicks }) {
  for (const id of kicks) {
    const { players, audio } = sourceOf(song, id), drums = drumsOf(song, id);
    if (players.length === 1 && !audio && drums.length === 1) return { id, trackId: partsOf(id).track, ...drums[0] };
  }
  return null;
}
/** What the channel plays now, in the words of a change. */
export const soundNow = ({ instrument: i, pad }) => (pad ? { pads: i.pads, multiSamples: i.multiSamples }
  : { url: i.url, audioBuffer: i.audioBuffer, assetId: i.assetId ?? null, gain: i.gain ?? 1, sampleStart: i.sampleStart ?? 0, sampleEnd: i.sampleEnd ?? 1, reverse: Boolean(i.reverse) });
/** Another kick there, `by` as loud. */
function soundOfKick({ instrument: i, pad }, kick, by) {
  if (!pad) return { url: kick.id, audioBuffer: kick.buffer, assetId: null, gain: +((i.gain ?? 1) * by).toFixed(3), sampleStart: 0, sampleEnd: 1, reverse: false };
  const pads = i.pads.map((p) => (p.note === pad.note ? { ...p, sound: kick.sound, pitch: 0, gain: +(p.gain * by).toFixed(3) } : p));
  return { pads, multiSamples: padRecordings(pads) };
}
/** Only for a render: under its own name it would find the recordings of the running kit. */
const unnamed = (instrument, change) => ({ [instrument.id]: { ...change, id: `try:${instrument.id}` } });

/**
 * The longest decay that lets the bass through, in the words of a kick that suits: { id, change: { [instrument]: values }, take,
 * settings }. Null when none is needed or it is no sampler.
 */
export async function shorterKick(effect) {
  const { place: { song, laid, kicks, meet }, take } = effect.status, { rate } = take, drums = kicks.flatMap((id) => drumsOf(song, id));
  if (!take.found.advice.shorten || !drums.length) return null;
  const louder = 10 ** ((take.found.advice.raise?.by || 0) / 20), bass = louder === 1 ? take.bass : take.bass.map((v) => v * louder);
  let best = null;
  for (const decay of DECAYS) {
    const change = shortened(drums, decay);
    if (!Object.keys(change).length) continue;
    const sounds = together(await kicksOf(song, effect.at, meet, laid, rate, change), bass.length), { found } = await help('tried', { rate, bass, ...sounds });
    if (effect.gone || effect.status.take !== take) return null;
    best = { change, sounds, found };
    if (!found.advice.shorten) break;
  }
  if (!best) return null;
  // Whether it is short enough was asked for the bass as loud as it should be; what it sounds like now is another question
  const tried = await effect.takeOf({ bass: take.bass, ...best.sounds, ...(louder === 1 && { found: best.found }) }, take);
  return { id: 'shorter', change: best.change, take: tried, settings: tried.found.settings };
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
  const { song, laid, kicks, meet } = place, { rate } = take, { trackId, instrument, pad } = target;
  const loaded = pad ? PADS.filter((k) => k.sound !== pad.sound) : (await Promise.all(POOL.filter((k) => k.id !== instrument.url).map(async (kick) => ({ ...kick, buffer: await recordingOf(kick.id).catch(() => null) })))).filter((kick) => kick.buffer);
  const own = { id: 'own', url: instrument.url, buffer: instrument.audioBuffer, own: true }, all = [own, ...loaded];
  const firstNote = Object.values(song.patterns).flatMap((p) => p.data?.[instrument.id] || []).find((n) => n && !n.isMuted) || { pitch: 60 }, key = pad ? pad.note : firstNote.pitch ?? firstNote.note;
  // Every one of them hits once, through the channel as it is
  const players = all.map((kick, i) => ({ ...instrument, mixerTrackId: trackId, ...(!kick.own && soundOfKick(target, kick, 1)), id: `pool:${i}` }));
  const data = Object.fromEntries(players.map(({ id }, i) => [id, [{ id, time: i * SLOT * 4, length: SLOT * 4, pitch: key, velocity: 110 }]])), beats = SLOT * all.length;
  const range = { ...song, bpm: 120, patterns: { pool: { id: 'pool', length: beats * 4, data } }, openId: 'pool', instruments: players, clips: [] };
  const shots = await soundOf(range, trackId, null, { clips: [{ id: 'pool', type: 'pattern', patternId: 'pool', startTime: 0, duration: beats }], beats }, rate);
  if (gone()) return [];
  const slot = Math.round((SLOT * rate) / 2), cutOut = (i) => shots.slice(i * slot, i * slot + Math.round(rate * 1.2)), k = kicks.indexOf(target.id), { x: hits, gain: loud } = effect.parts[k];
  const others = kicks.length > 1 ? take.kick.map((v, i) => v - (hits[i] || 0) * loud) : null, some = (x) => x && x.slice(0, ENOUGH * rate), id = `${take.id} ${++searches}`;
  const least = Math.max(0.8, (take.found.facts.cleanNow ?? 0) + 0.1), ready = [];

  /** The whole song with it, as it will really sound. Null when that is not as good as the part that was tried. */
  const finish = async ({ kick, gain }) => {
    const change = soundOfKick(target, kick, gain), [part] = await kicksOf(song, effect.at, { kicks: [meet.kicks[k]] }, laid, rate, unnamed(instrument, change));
    const { kick: sum, ear } = together(effect.parts.map((other, i) => (i === k ? part : other)), take.kick.length), { found } = await help('tried', { rate, bass: take.bass, kick: sum, ear });
    if (gone() || !((found.facts.cleanNow ?? 0) >= least)) return null;
    const tried = await effect.takeOf({ bass: take.bass, kick: sum, ear, found }, take);
    return { id: kick.id, name: kick.name, instrumentId: instrument.id, trackId, change, take: tried, settings: found.settings };
  };

  try {
    const [{ colour, hits: there }] = await everybody('search', { id, rate, bass: some(take.bass), ownShot: cutOut(0), shots: loaded.map((kick, i) => ({ id: kick.id, x: cutOut(i + 1) })), own: some(hits).map((v) => v * loud), rest: some(others) });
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

const made = new WeakMap(); // take -> { shorter, suits }: promises, made once

/**
 * While somebody looks at it, a Dalgakıran works out what it can propose, and says so in its status:
 * shorter: the kick with a shorter decay, null if there is none, undefined while it is being looked for; suits: other kicks,
 * more may follow. Each is { id, change, take, settings }: `resultsOf(take)` tells what it would sound like;
 * seeking: it still looks for some. Returns how to end that.
 */
export function propose(effect) {
  let now = null, timer = null, tries = 0, gone = false;
  const close = openHelp(), work = async (take) => {
    const away = () => gone || now !== take;
    if (!made.has(take)) made.set(take, {});
    const own = made.get(take), seek = take.found.state !== 'fine' && Boolean(changeable(effect.status.place));
    if (seek) effect.say({ seeking: true });
    try {
      own.shorter ||= shorterKick(effect);
      if (seek) own.suits ||= suitingKicks(effect, (suits) => { if (!away()) effect.say({ suits }); });
      await Promise.all([own.shorter.then((shorter) => { if (!away()) effect.say({ shorter }); }), own.suits?.then((suits) => { if (!away()) effect.say({ suits, seeking: false }); })]);
    } catch (error) {
      made.delete(take);
      if (away()) return;
      if (tries++ < 2) { timer = setTimeout(work, 1000, take); return; }
      effect.say({ seeking: false });
      console.warn('Dalgakıran has no proposal:', error);
    }
  };
  const unwatch = effect.watch(({ state, take }) => {
    const next = state === 'ready' && take?.both.length ? take : null;
    if (next === now) return;
    now = next;
    tries = 0;
    clearTimeout(timer);
    effect.say({ shorter: undefined, suits: [], seeking: false });
    effect.hold();
    if (next) timer = setTimeout(work, 500, next);
  });
  return () => { gone = true; clearTimeout(timer); unwatch(); close(); if (now) made.delete(now); effect.say({ shorter: undefined, suits: [], seeking: false }); effect.hold(); };
}

/** Puts a sound into the running channel, without a word to the project. */
export function putKick(instrumentId, { audioBuffer, ...values }) {
  const running = AudioEngineGlobal.get()?.instruments?.get(instrumentId);
  if (!running) return;
  // Its own copy: it may still be the very object the project keeps
  if (values.pads) { running.data = { ...running.data }; running.updateParameters(values); return; }
  if (!running.setBuffer) return;
  running.data = { ...running.data, ...values };
  running.setBuffer(audioBuffer);
}

// ---- one press, one step

const now = (store, id) => store.getState().instruments.find((i) => i.id === id);
const pick = (object, names) => Object.fromEntries(names.map((name) => [name, object?.[name]]));

/** Every step a Dalgakıran makes, its own or on another channel, goes on the same list as the notes. */
export function step(effectId, does, apply, undo) {
  const command = { room: effectId, does, execute: apply, undo, getDescription: () => 'Dalgakıran' };
  commandManager.execute(command);
  return command;
}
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

export function shortenKick(effectId, { change }) {
  const ids = Object.keys(change), before = Object.fromEntries(ids.map((id) => [id, pick(now(useInstrumentsStore, id), Object.keys(change[id]))]));
  const set = (values) => ids.forEach((id) => now(useInstrumentsStore, id) && useInstrumentsStore.getState().updateInstrument(id, values[id]));
  // A channel that never had an envelope has no values to go back to: switched off, they do not matter to the ear. In the
  // project they are gone again
  const never = Object.fromEntries(ids.map((id) => [id, Object.keys(change[id]).filter((name) => before[id][name] === undefined)]));
  const forget = () => { if (Object.values(never).some((names) => names.length)) useInstrumentsStore.setState((state) => ({ instruments: state.instruments.map((i) => (never[i.id]?.length ? Object.fromEntries(Object.entries(i).filter(([name]) => !never[i.id].includes(name))) : i)) })); };
  for (const id of ids) if (!change[id].pads) before[id] = { envelopeEnabled: Boolean(before[id].envelopeEnabled), attack: before[id].attack ?? 0, decay: before[id].decay ?? 0, sustain: before[id].sustain ?? 100, release: before[id].release ?? 50 };
  return step(effectId, 'kick', () => set(change), () => { set(before); forget(); });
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

/** In front of all other effects a kick on its own channel can be told from the bass (`blocked` in the status). */
export function moveFirst(effectId, trackId) {
  const place = () => useMixerStore.getState().mixerTracks.find((t) => t.id === trackId)?.insertEffects.findIndex((fx) => fx.id === effectId) ?? -1, from = place();
  const move = (to) => place() >= 0 && useMixerStore.getState().reorderEffect(trackId, place(), to);
  return step(effectId, 'first', () => move(0), () => move(from));
}

const chainOf = (trackId) => useMixerStore.getState().mixerTracks.find((t) => t.id === trackId)?.insertEffects || [], pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** A new Dalgakıran on a channel, at a place in its chain. Its id, when it runs. */
async function put(trackId, settings, place) {
  const before = new Set(chainOf(trackId).map((fx) => fx.id)), fresh = () => chainOf(trackId).find((fx) => !before.has(fx.id)), { handleMixerEffectAdd } = useMixerStore.getState();
  if (!handleMixerEffectAdd(trackId, 'MakeRoom', settings)) { await pause(150); if (!handleMixerEffectAdd(trackId, 'MakeRoom', settings)) return null; } // the mixer lets one through at a time
  for (let i = 0; i < 100 && !(fresh() && EffectService.getEffectNode(trackId, fresh().id)?.watch); i++) await pause(30);
  await pause(30); // it gets its lasting id right after it runs
  const at = chainOf(trackId).findIndex((fx) => fx.id === fresh()?.id);
  if (at >= 0 && place !== undefined && place < at) useMixerStore.getState().reorderEffect(trackId, at, place);
  return fresh()?.id ?? null;
}
/**
 * From a drum to the channel of the bass, where it starts afresh. One step. `moved(effectId, trackId)`: it runs there now.
 * What is on the new channel comes first, so that nothing is lost when that fails.
 */
export function moveTo(effectId, from, to, moved = () => {}) {
  const place = chainOf(from).findIndex((fx) => fx.id === effectId), { settings } = chainOf(from)[place];
  let id = effectId, turn = Promise.resolve();
  const go = (there, away, values, at) => {
    turn = turn.then(async () => {
      const next = await put(there, values, at);
      if (!next) return;
      useMixerStore.getState().handleMixerEffectRemove(away, id);
      command.room = id = next;
      moved(next, there);
    }).catch((error) => console.warn('Dalgakıran could not move:', error));
    return turn;
  };
  const command = step(effectId, 'moved', () => go(to, from, {}), () => go(from, to, settings, place));
  return turn;
}

export function switchOff(effectId, trackId, otherId) {
  const there = () => useMixerStore.getState().mixerTracks.find((t) => t.id === trackId)?.insertEffects.some((fx) => fx.id === otherId);
  const set = (bypass) => there() && useMixerStore.getState().handleMixerEffectChange(trackId, otherId, 'bypass', bypass);
  return step(effectId, 'compressor', () => set(true), () => set(false));
}
