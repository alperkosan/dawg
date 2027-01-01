/**
 * Undo and redo of the mixer, one history for its flat view, its stage and the faders of a channel in other windows.
 *
 * A step remembers the mix before and after it. These are the objects of the store itself, which never change, so it costs
 * nothing. Taking a step back does not put the old mix there: only what the step changed is changed back. What was done
 * since without a step (an effect in its own window, which has its own history) stays.
 *
 * A solo is no step: it is for listening, and nobody wants to go through it to get back to a fader.
 */
import { create } from 'zustand';
import { MixerService } from '@/lib/services/MixerService';
import { EffectService } from '@/lib/services/EffectService';
import { EngineStateSyncService } from '@/lib/services/EngineStateSyncService';
import { activePanel } from '@/lib/utils/windowManager';
import { pluginRegistry } from '@/config/pluginConfig';
import { storeManager } from './StoreManager';
import { useInstrumentsStore } from './useInstrumentsStore';
import { useMixerStore } from './useMixerStore';
import { usePanelsStore } from './usePanelsStore';

const LIMIT = 100;
const PAUSE = 500; // ms: turns of the wheel closer than this belong together

export const useMixerHistory = create(() => ({ past: [], future: [] }));

/** Channels and effects an undo took away, as they were then: a redo brings back what was turned on them since. */
const attic = new Map();
const listeners = new Set();
/** For those who still have something to write into the mix a moment later. */
export const onMixerRewind = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };

let press = 0, down = false; // everything one press of the mouse or finger moves is one step
if (typeof window !== 'undefined') {
  for (const name of ['pointerdown', 'mousedown']) window.addEventListener(name, () => { press++; down = true; }, true);
  for (const name of ['pointerup', 'mouseup', 'dragend']) window.addEventListener(name, () => { down = false; }, true);
}

/** Which press of the mouse or finger this is, and whether it still goes on: for steps that are kept elsewhere. */
export const gestureNow = () => ({ press, down });

// --- The mix at one moment ---

export function mixerMoment() {
  const { mixerTracks, mutedChannels, monoChannels, soloedChannels } = useMixerStore.getState();
  return { mixerTracks, mutedChannels, monoChannels, soloedChannels, routes: routesOf(useInstrumentsStore.getState().instruments) };
}

let lastRoutes = { instruments: null, routes: new Map() };
function routesOf(instruments) {
  if (lastRoutes.instruments === instruments) return lastRoutes.routes;
  const routes = new Map(instruments.map((instrument) => [instrument.id, instrument.mixerTrackId])), { routes: old } = lastRoutes;
  const same = old.size === routes.size && [...routes].every(([id, to]) => old.get(id) === to);
  lastRoutes = { instruments, routes: same ? old : routes };
  return lastRoutes.routes;
}

const LISTS = { mixerTracks: 'id', insertEffects: 'id', sends: 'busId' }; // their items, and what tells them apart
const isPlain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const equal = (a, b) => a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));
const sameSet = (a, b) => a === b || (a.size === b.size && [...a].every((id) => b.has(id)));
const sameMix = (a, b) => equal(a.mixerTracks, b.mixerTracks) && a.routes === b.routes
  && ['mutedChannels', 'monoChannels', 'soloedChannels'].every((name) => sameSet(a[name], b[name]));

// --- Changing back what a step changed ---

const revive = (item, id) => { const kept = attic.get(id); attic.delete(id); return kept || item; };

/** `now` with every difference between `from` and `to`, and nothing else. */
function patch(now, from, to) {
  let next = now;
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (equal(from[key], to[key])) continue;
    let value = to[key];
    if (LISTS[key] && [now[key], from[key], to[key]].every(Array.isArray)) value = patchList(now[key], from[key], to[key], LISTS[key]);
    else if (key === 'settings' && [now[key], from[key], to[key]].every(isPlain)) value = patch(now[key], from[key], to[key]);
    if (next === now) next = { ...now };
    if (value === undefined) delete next[key]; else next[key] = value;
  }
  return next;
}

function patchList(now, from, to, key) {
  const was = new Map(from.map((item) => [item[key], item])), will = new Map(to.map((item) => [item[key], item]));
  const next = new Map();
  for (const item of now) {
    const id = item[key];
    if (was.has(id) && !will.has(id)) { if (key === 'id') attic.set(id, item); continue; }
    next.set(id, was.has(id) ? patch(item, was.get(id), will.get(id)) : item);
  }
  let added = false;
  for (const [id, item] of will) if (!was.has(id) && !next.has(id)) { next.set(id, revive(item, id)); added = true; }
  const shared = (list, other) => list.map((item) => item[key]).filter((id) => other.has(id)).join('\n');
  if (!added && shared(from, will) === shared(to, was)) return next.size === now.length && now.every((item) => next.get(item[key]) === item) ? now : [...next.values()];
  // In the order of `to`. What it does not know stays behind the one it stood behind
  const order = to.map((item) => item[key]).filter((id) => next.has(id));
  now.forEach((item, i) => {
    if (will.has(item[key]) || !next.has(item[key])) return;
    order.splice(i ? order.indexOf(now[i - 1][key]) + 1 : 0, 0, item[key]);
  });
  return order.map((id) => next.get(id));
}

function patchSet(now, from, to) {
  if (sameSet(from, to)) return now;
  const next = new Set(now);
  for (const id of from) if (!to.has(id)) next.delete(id);
  for (const id of to) if (!from.has(id)) next.add(id);
  return next;
}

/** The mix `now`, with everything that differs between the moments `from` and `to` brought to `to`. */
export function rewind(now, from, to) {
  const routes = new Map(now.routes);
  if (from.routes !== to.routes) for (const [id, place] of to.routes) if (from.routes.has(id) && from.routes.get(id) !== place && routes.has(id)) routes.set(id, place);
  return {
    mixerTracks: from.mixerTracks === to.mixerTracks ? now.mixerTracks : patchList(now.mixerTracks, from.mixerTracks, to.mixerTracks, 'id'),
    mutedChannels: patchSet(now.mutedChannels, from.mutedChannels, to.mutedChannels),
    monoChannels: patchSet(now.monoChannels, from.monoChannels, to.monoChannels),
    soloedChannels: patchSet(now.soloedChannels, from.soloedChannels, to.soloedChannels),
    routes,
  };
}

// --- Into the project and the sound ---

const shape = (tracks) => JSON.stringify(tracks.map(({ id, output, sends, insertEffects }) => [
  id, output, Array.isArray(sends) ? sends.map((send) => [send.busId, Boolean(send.preFader)]) : sends, (insertEffects || []).map((fx) => fx.id)]));

function settle(before, next) {
  const exists = new Set(next.mixerTracks.map((track) => track.id));
  const { activeChannelId } = useMixerStore.getState();
  const touched = next.mixerTracks.find((track, i) => track !== before.mixerTracks[i] && !before.mixerTracks.includes(track))?.id
    ?? [...next.mutedChannels, ...next.monoChannels, ...before.mutedChannels, ...before.monoChannels].find((id) => exists.has(id)
      && (next.mutedChannels.has(id) !== before.mutedChannels.has(id) || next.monoChannels.has(id) !== before.monoChannels.has(id)));
  const { routes, ...mix } = next;
  useMixerStore.setState({ ...mix, activeChannelId: touched || (exists.has(activeChannelId) ? activeChannelId : 'master') });

  const old = new Map(before.mixerTracks.map((track) => [track.id, track]));
  for (const [id, place] of routes) if (old.has(place) && !exists.has(place)) routes.set(id, 'master');
  for (const id of old.keys()) if (!exists.has(id)) MixerService.removeMixerInsert(id);
  const effects = new Set(next.mixerTracks.flatMap((track) => (track.insertEffects || []).map((fx) => fx.id)));
  for (const track of before.mixerTracks) for (const fx of track.insertEffects || []) if (!effects.has(fx.id)) storeManager.togglePanelIfOpen(`effect-${fx.id}`);

  for (const track of next.mixerTracks) {
    const was = old.get(track.id);
    if (!was || was === track) continue;
    if (track.volume !== was.volume) MixerService.setTrackVolume(track.id, track.volume);
    if (track.pan !== was.pan) MixerService.setTrackPan(track.id, track.pan);
    if (Array.isArray(track.sends)) for (const send of track.sends) MixerService.setSendLevel(track.id, send.busId, send.level);
    for (const fx of track.insertEffects || []) {
      const old = was.insertEffects?.find((other) => other.id === fx.id);
      if (!old || old === fx) continue;
      if (Boolean(fx.bypass) !== Boolean(old.bypass)) EffectService.toggleBypass(track.id, fx.id, Boolean(fx.bypass));
      const defaults = pluginRegistry[fx.type]?.defaultSettings || {};
      for (const key of new Set([...Object.keys(old.settings || {}), ...Object.keys(fx.settings || {})])) {
        if (equal(old.settings?.[key], fx.settings?.[key])) continue;
        const value = fx.settings?.[key] ?? defaults[key] ?? (key === 'scSourceId' ? '' : undefined);
        if (value !== undefined) EffectService.updateEffectParam(track.id, fx.id, key, value);
      }
    }
  }
  MixerService.applySwitches(useMixerStore.getState());

  const { instruments } = useInstrumentsStore.getState();
  if (instruments.some((instrument) => routes.get(instrument.id) !== instrument.mixerTrackId)) {
    useInstrumentsStore.setState({ instruments: instruments.map((instrument) => (routes.get(instrument.id) === instrument.mixerTrackId ? instrument : { ...instrument, mixerTrackId: routes.get(instrument.id) })) });
  }
  // Channels, effects and routes that came or went are rebuilt from the project, as when it is opened
  if (shape(before.mixerTracks) !== shape(next.mixerTracks) || before.routes !== routesOf(useInstrumentsStore.getState().instruments)) {
    void EngineStateSyncService.getInstance().syncMixerTracks();
  }
}

// --- Steps ---

/** A step that began at the moment `before`. `held`: it goes on while the same thing is moved. */
export function recordMixerStep({ what, id = null, held = false, of = '' }, before) {
  const after = mixerMoment(), { past } = useMixerHistory.getState(), last = past.at(-1), now = performance.now();
  const key = held ? `${what}:${id}:${of}` : null;
  const goesOn = key && last?.key === key && ((down && last.press === press) || now - last.time < PAUSE);
  const start = goesOn ? last.before : before, rest = goesOn ? past.slice(0, -1) : past;
  if (sameMix(start, after)) { if (goesOn) useMixerHistory.setState({ past: rest }); return; }
  attic.clear();
  const name = (after.mixerTracks.find((track) => track.id === id) || before.mixerTracks.find((track) => track.id === id))?.name || '';
  const step = { what, id, name, key, press, time: now, at: Date.now(), from: activePanel(usePanelsStore.getState()), before: start, after };
  useMixerHistory.setState({ past: [...rest.slice(1 - LIMIT), step], future: [] });
}

/** Does `act`, and everything it changes in the mixer is one step to take back. Returns what `act` returns. */
export function mixerStep(step, act) {
  const before = mixerMoment(), result = act();
  recordMixerStep(step, before);
  return result;
}

/** Takes back what changed between two moments, for a command that is no step of the mixer itself. */
export function rewindMixer(from, to) {
  listeners.forEach((listener) => listener());
  const now = mixerMoment();
  settle(now, rewind(now, from, to));
}

/** Takes the last step back. Returns it, or null without one. */
export function undoMixer() {
  const { past, future } = useMixerHistory.getState(), step = past.at(-1);
  if (!step) return null;
  rewindMixer(step.after, step.before);
  useMixerHistory.setState({ past: past.slice(0, -1), future: [{ ...step, key: null, undoneAt: Date.now() }, ...future] });
  return step;
}

export function redoMixer() {
  const { past, future } = useMixerHistory.getState(), step = future[0];
  if (!step) return null;
  rewindMixer(step.before, step.after);
  useMixerHistory.setState({ past: [...past, { ...step, at: Date.now() }], future: future.slice(1) });
  return step;
}

/** For a window with a history of its own: takes back a fader that was moved there, if that is newer than its own last edit. */
export const undoMixerFrom = (panelId, ownLastEdit = 0) => (canUndoFrom(panelId)(useMixerHistory.getState()) && useMixerHistory.getState().past.at(-1).at > ownLastEdit ? undoMixer() : null);
export const redoMixerFrom = (panelId, ownLastUndo = 0) => (canRedoFrom(panelId)(useMixerHistory.getState()) && useMixerHistory.getState().future[0].undoneAt > ownLastUndo ? redoMixer() : null);

/** Selectors: was the last step made in this window? */
export const canUndoFrom = (panelId) => ({ past }) => past.at(-1)?.from === panelId;
export const canRedoFrom = (panelId) => ({ future }) => future[0]?.from === panelId;

/** Another project was opened. */
export function clearMixerHistory() {
  attic.clear();
  useMixerHistory.setState({ past: [], future: [] });
}
