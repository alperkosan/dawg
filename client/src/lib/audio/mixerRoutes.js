import { EffectFactory } from './effects/EffectFactory.js';
import { UNDER, keysOf, originalOf, partsOf } from './effects/make-room/settings.js';
import { MixerInsert } from '../core/MixerInsert.js';

/** The bus a track plays through instead of going straight to the master, or null. */
export const outputBusOf = (track) => (track?.output && track.output !== 'master' ? track.output : null);

/** Every bus a track feeds: the one it plays through and those it sends to. */
export function busesFedBy(track) {
  const sends = Array.isArray(track?.sends) ? track.sends.map((send) => send?.busId) : [];
  return [outputBusOf(track), ...sends].filter(Boolean);
}

/** The first muted channel a track plays through, itself included, or null: behind it there is no sound. */
export function mutedOnTheWay(tracks, muted, id) {
  if (!muted?.size) return null;
  for (let at = id, steps = 0; at && steps <= tracks.length; steps++) {
    if (muted.has(at)) return at;
    at = at === 'master' ? null : outputBusOf(tracks.find((track) => track.id === at)) || 'master';
  }
  return null;
}

/** The channels with an effect that listens to this one: a sidechain is a way for sound too. */
const listenersTo = (tracks, id) => tracks.filter((track) => track.id !== id && (track.insertEffects || []).some((fx) => fx.settings?.scSourceId === id)).map((track) => track.id);

/** Would the sound of `from` come back to it if it also went to `to`, as a sound or as a key? Such a circle falls silent or feeds back. */
export function wouldLoop(tracks, from, to) {
  const byId = new Map(tracks.map((track) => [track.id, track])), onward = new Set([to]);
  for (const id of onward) for (const next of [...busesFedBy(byId.get(id)), ...listenersTo(tracks, id)]) onward.add(next);
  return onward.has(from);
}

/** The channels an effect on `trackId` can listen to, and the one it listens to already. */
export const keySources = (tracks, trackId, chosen = null) => tracks.filter(({ id, type }) => id !== trackId && type !== 'master' && (id === chosen || !wouldLoop(tracks, id, trackId)));

/**
 * Who sounds while channels are soloed: they, everything they play into, and everything that plays into them. That is
 * "Alt Solo" of FL Studio. A solo that closed the group of a channel, or the channels of a group, would be silent.
 * @param {Array} tracks
 * @param {Set<string>} soloed
 * @returns {Set<string>} ids, the master among them
 */
export function heardWithSolo(tracks, soloed) {
  const onward = new Map(tracks.map((track) => [track.id, busesFedBy(track)])), back = new Map();
  for (const [id, buses] of onward) for (const bus of buses) back.set(bus, [...(back.get(bus) || []), id]);
  const heard = new Set(['master']);
  for (const ways of [onward, back]) {
    const found = new Set(soloed);
    for (const id of found) for (const next of ways.get(id) || []) found.add(next); // what is added here is visited as well
    found.forEach((id) => heard.add(id));
  }
  return heard;
}

/**
 * Mixer channels whose input has two channels in the studio, whoever plays: every instrument and every fader before them ends
 * in a stereo panner, also while it is silent. A mono recording is 3 dB louder there than in a channel of its own.
 */
export function stereoChannels(instruments, tracks) {
  const found = new Set(Object.values(instruments).map((instrument) => instrument?.mixerTrackId).filter(Boolean));
  for (const track of Object.values(tracks)) {
    if (outputBusOf(track)) found.add(outputBusOf(track));
    // One before the fader passes on what the channel gets
    for (const send of Array.isArray(track?.sends) ? track.sends : []) if (send?.busId && !send.preFader) found.add(send.busId);
  }
  for (let size = 0; size !== found.size;) {
    size = found.size;
    for (const [id, track] of Object.entries(tracks)) if (found.has(id)) busesFedBy(track).forEach((bus) => found.add(bus));
  }
  return found;
}

function orderedEffects(track) {
  const effects = track?.insertEffects || track?.effects || [];
  if (!(effects instanceof Map)) return effects;
  return Array.from(track.effectOrder || effects.keys(), id => {
    const fx = effects.get(id);
    return fx && fx.id == null ? { ...fx, id } : fx;
  }).filter(Boolean);
}

const latency = (fx, rate) => fx.bypass ? 0 :
  EffectFactory.getLatencySamples(fx.type, fx.settings || fx.parameters, rate) || 0;

/** Samples from the input of a channel to the ear. Live inserts use Maps, offline snapshots use plain objects. Master is common to all routes. */
export function routeLatency(trackId, tracks, sampleRate, includeMaster = true) {
  const { routes } = walk(tracks, sampleRate, waitsOf(tracks, sampleRate)), master = routes.get('master') || 0;
  return (routes.get(trackId) ?? master) - (includeMaster ? 0 : master);
}

const NONE = new Map();

const has = (tracks, id) => (tracks instanceof Map ? tracks.has(id) : Boolean(tracks[id]));
/** Seconds between the ear and the place where a kick is listened to: behind the fader of its channel, or, one kick alone, in front of all its effects. */
const placeOf = (id, tracks, { faders, routes }, rate) => (has(tracks, id) || partsOf(id).low ? faders.get(partsOf(id).low ? partsOf(id).track : id) : routes.has(partsOf(id).track) ? routes.get(partsOf(id).track) / rate : undefined);
/** Does this kick play on the very channel that listens to it? */
const isOwn = (id, trackId) => { const { track, instrument, mark } = partsOf(id); return instrument !== null && (mark ? mark === 'own' : track === trackId); };

/** Every effect that listens to kicks: { trackId, effectId, sources }. */
function listenersOf(tracks) {
  const found = [];
  for (const [trackId, track] of tracks instanceof Map ? tracks : Object.entries(tracks)) {
    orderedEffects(track).forEach((fx, i) => { const sources = keysOf(fx).filter((id) => id !== trackId); if (sources.length) found.push({ trackId, effectId: fx.id ?? i, sources }); });
  }
  return found;
}

/**
 * A Dalgakıran has to hear the kick at the sample at which it meets the bass. When the bass has a longer way to go behind it
 * than the kick has behind its fader, the kick is held back there, after it was listened to: samples per channel.
 */
function waitsOf(tracks, rate, listeners = listenersOf(tracks), plain = null) {
  if (!listeners.length) return NONE;
  const timing = plain || walk(tracks, rate, NONE), waits = new Map(); // on top of what the sends make it wait
  for (const { trackId, effectId, sources } of listeners) for (const id of sources) {
    if (isOwn(id, trackId) && !has(tracks, id)) continue; // it cannot come late to itself
    const wait = Math.round(((timing.effects.get(effectId)?.seconds ?? 0) - (placeOf(id, tracks, timing, rate) ?? Infinity)) * rate), channel = has(tracks, id) ? id : partsOf(id).track;
    if (wait > (waits.get(channel) || 0)) waits.set(channel, wait);
  }
  return waits;
}

/**
 * How late every place of the mixer is, in seconds or samples. `keys`: what each listening effect hears, and how long that
 * has to wait on its way there. `waits`: how long a channel is held back behind its fader, for those who listen to it and for
 * a longer way it takes through a send. `sendWaits`: the same for each of its sends, channel -> bus -> samples.
 */
export function mixerTiming(tracks, rate) {
  const listeners = listenersOf(tracks), plain = walk(tracks, rate, NONE), waits = waitsOf(tracks, rate, listeners, plain);
  const timing = waits.size ? walk(tracks, rate, waits) : plain;
  const keys = listeners.map(({ trackId, effectId, sources }) => ({
    trackId, effectId,
    sources: sources.map((id) => [id, placeOf(id, tracks, timing, rate)]).filter(([, place]) => place !== undefined).map(([id, place]) => ({ id, own: isOwn(id, trackId), under: partsOf(id).low ? UNDER : null, seconds: Math.max(0, place - timing.effects.get(effectId).seconds) })),
  }));
  return { ...timing, keys };
}

/**
 * One kick of a running channel by itself: a silent insert that is fed by that instrument or pad alone, in front of the
 * effects of the channel. It follows the fader, unless the listener sits in front of that fader too.
 */
function echoOf(inserts, instruments, id, own) {
  const { track, instrument, note } = partsOf(id), insert = inserts.get(track), name = own ? `own:${id}` : id;
  const source = note === null ? insert?._instrumentOutputs?.get(instrument) : insert?._instrumentOutputs?.has(instrument) && instruments?.get(originalOf(instrument))?.apart?.(note); // a pad with a channel of its own belongs to a part of its kit
  if (!source) return null;
  insert.kicks ||= new Map();
  if (!insert.kicks.has(name)) {
    const echo = new MixerInsert(insert.audioContext, name);
    echo.gainNode.gain.value = 1;
    insert.kicks.set(name, { insert: echo });
  }
  const echo = insert.kicks.get(name);
  if (echo.source && echo.source !== source) try { echo.source.disconnect(echo.insert.input); } catch { /* it was rebuilt */ }
  source.connect(echo.insert.input); // a channel that was routed again has cut it; twice is as good as once
  echo.source = source;
  if (!own) insert.setEcho(id, echo.insert);
  return echo.insert;
}

/** Puts the waits and the listening into running inserts, live or of a render. `instruments`: the running ones, only live. */
export function connectKeys(inserts, { waits, sendWaits, keys }, rate, instruments = null) {
  for (const [id, insert] of inserts) {
    insert.setWait?.((waits.get(id) || 0) / rate);
    for (const busId of insert.sends?.keys() || []) insert.setSendWait?.(busId, (sendWaits.get(id)?.get(busId) || 0) / rate);
  }
  const heard = new Map(keys.map(({ trackId, effectId, sources }) => [`${trackId} ${effectId}`, sources]));
  for (const [trackId, insert] of inserts) {
    // One that was switched off hears nobody
    for (const effectId of new Set([...(insert.keys?.keys() || []), ...keys.filter((key) => key.trackId === trackId).map((key) => key.effectId)])) {
      insert.setKeys?.(effectId, (heard.get(`${trackId} ${effectId}`) || []).map((source) => ({ ...source, insert: inserts.get(source.under ? partsOf(source.id).track : source.id) || (instruments && echoOf(inserts, instruments, source.id, source.own)) })).filter((source) => source.insert?.output));
    }
  }
  if (!instruments) return;
  // Kicks nobody listens to any more
  const wanted = new Set(keys.flatMap(({ sources }) => sources.map(({ id, own }) => (own ? `own:${id}` : id))));
  for (const insert of inserts.values()) for (const [name, { insert: echo, source }] of insert.kicks || []) {
    if (wanted.has(name)) continue;
    try { source.disconnect(echo.input); } catch { /* gone before */ }
    insert.setEcho(name, null);
    echo.dispose();
    insert.kicks.delete(name);
  }
}

const sendsOf = ({ sends } = {}) => (sends instanceof Map ? Array.from(sends, ([busId, { preFader }]) => ({ busId, preFader })) : Array.isArray(sends) ? sends.filter((send) => send?.busId) : []);

/**
 * Walk backwards from the ear. Each processor sees the signal before its own delay. A sound that leaves a channel on several
 * ways, its output and its sends, would be heard several times if one of them is longer: a comb instead of a parallel
 * compressor. So the longest way counts for the channel, and the others wait. `held`: samples a channel waits besides.
 */
function walk(tracks, rate, held) {
  const live = tracks instanceof Map, trackOf = (id) => (live ? tracks.get(id) : tracks[id]);
  const routes = new Map(), faders = new Map(), effects = new Map(), inserts = new Map(), waits = new Map(), sendWaits = new Map();
  const visit = id => {
    if (routes.has(id)) return routes.get(id);
    routes.set(id, 0); // break malformed routing cycles
    const track = trackOf(id);
    const output = live ? track?.routedBusId : outputBusOf(track);
    const chain = orderedEffects(track), lates = chain.map((fx) => latency(fx, rate)), own = lates.reduce((sum, n) => sum + n, 0);
    const out = id === 'master' ? 0 : visit(output || 'master');
    const ways = sendsOf(track).filter(({ busId }) => busId !== id && trackOf(busId)).map(({ busId, preFader }) => ({ busId, pre: Boolean(preFader), rest: visit(busId) }));
    // From the fader to the ear. A send before the fader leaves before the effects as well
    const behind = Math.max(out, ...ways.map(({ pre, rest }) => (pre ? rest - own : rest))) + (held.get(id) || 0);
    let samples = behind + own;
    if (behind > out) waits.set(id, behind - out);
    const late = ways.map(({ busId, pre, rest }) => [busId, (pre ? samples : behind) - rest]).filter(([, n]) => n > 0);
    if (late.length) sendWaits.set(id, new Map(late));
    faders.set(id, behind / rate);
    routes.set(id, samples);
    const offsets = new Map();
    inserts.set(id, offsets);
    chain.forEach((fx, i) => {
      const position = { node: fx.node, seconds: samples / rate };
      offsets.set(fx.id ?? i, position);
      effects.set(fx.id ?? i, position);
      samples -= lates[i];
    });
    return routes.get(id);
  };
  for (const id of live ? tracks.keys() : Object.keys(tracks)) visit(id);
  return { routes, faders, effects, inserts, waits, sendWaits };
}

export function renderOffsets(tracks, rate, trimSamples) {
  const { inserts } = mixerTiming(tracks, rate);
  return (trackId, effectId) => trimSamples / rate - (inserts.get(trackId)?.get(effectId)?.seconds ?? 0);
}
