import commandManager from '@/lib/commands/CommandManager';
import { tapInput } from './capture';
import { soundOn } from './sound';

// Only the settings object created by a bare Add can still be waiting for its first sound.
// Loading, duplicating, resetting or even editing back to the defaults creates another object.
export const fresh = new WeakSet();
const sessions = new WeakMap();
const recordings = new WeakMap();
const gestures = new WeakMap();
export const kinds = ['clean', 'punch', 'soft', 'bite', 'breathe'];

export function effectOn(store, trackId, id) {
  return store.getState().mixerTracks.find(t => t.id === trackId)?.insertEffects.find(f => f.id === id);
}

export function canFit(fx) {
  return fresh.has(fx.settings) && !fx.presetId && !fx.presetName && !fx.bypass;
}

function commit(store, track, id, settings, auto, defaults) {
  const fx = effectOn(store, track, id);
  if (!fx || (auto && !canFit(fx))) return;
  const before = {}, after = {};
  for (const [name, value] of Object.entries(settings)) {
    if (typeof value !== 'number' || value === (fx.settings[name] ?? defaults?.[name])) continue;
    before[name] = fx.settings[name] ?? defaults?.[name];
    after[name] = value;
  }
  const apply = values => {
    if (effectOn(store, track, id)) store.getState().handleMixerEffectChange(track, id, values);
  };
  fresh.delete(fx.settings);
  if (!Object.keys(after).length) return;
  if (auto) apply(after);
  else commandManager.execute({ execute: () => apply(after), undo: () => apply(before), getDescription: () => 'Pressure' });
}

export function connect(store, track, id, node, view) {
  const effect = () => effectOn(store, track, id);
  if (!node?.port || !effect()) return;
  if (sessions.has(node)) return view && sessions.get(node)(view);
  if (!view && !canFit(effect())) return;

  let worker, detach, unsubscribe, closed = false, writing = false;
  let fx = effect(), base, pending, busy, latest, held, hovering, before;
  const state = { fitted: gestures.get(fx.settings)?.fitted };
  let cards = {}, waiting = [], generation = 0, heard = null;
  const finished = [];
  const publish = () => view?.({ ...state, result: held || base, cards, before, send, preview: held?.params });
  const post = data => node.port.postMessage({ type: 'audition', ...data });
  function monitor() {
    if (before && base) post({ before: true, gain: 10 ** (base.level / 20) });
    else if (held) post({ params: held.params, gain: hovering ? 10 ** ((base.level - held.level) / 20) : 1 });
    else post();
  }
  function close() {
    if (closed) return;
    closed = true;
    sessions.delete(node);
    detach?.();
    unsubscribe?.();
    worker?.terminate();
    post();
  }
  function fail() {
    if (closed) return;
    close();
    view?.({ failed: true });
  }
  function attach(listener) {
    view = listener;
    publish();
    return close;
  }
  function queue(action, goal, kind) {
    if (pending?.action === 'keep') finished.push(pending);
    pending = { action, goal, kind, generation: ++generation };
    run();
  }
  // A drag coalesces only intermediate requests. A click can arrive before the first capture.
  function run() {
    if (busy || closed) return;
    if (finished.length && base) {
      busy = finished.shift();
    } else if (pending && base) {
      busy = pending;
      pending = null;
    } else if (latest && (!base || (!held && !hovering && !before))) {
      const audio = latest;
      latest = null;
      busy = { audio, action: audio.complete && canFit(fx) && !pending ? 'auto' : 'read', generation };
    } else if (base && waiting.length && view && !held && !hovering) {
      busy = { action: 'card', goal: base.goal, kind: waiting.shift(), generation };
    } else return;
    try {
      if (!worker) {
        worker = new Worker('/worklets/result/compressor.worker.js', { type: 'module' });
        worker.onerror = worker.onmessageerror = fail;
        worker.onmessage = receive;
      }
      worker.postMessage({ ...busy, settings: { ...view?.defaults, ...fx.settings }, gesture: gestures.get(fx.settings) });
    } catch { fail(); }
  }
  function send(action, goal, kind) {
    if (closed) return;
    if (action === 'before') {
      before = goal;
      monitor();
      publish();
      run();
      return;
    }
    if (action === 'cancel') {
      if (!hovering && !held && !pending && busy?.action !== 'preview') return;
      if (pending?.action === 'keep' || busy?.action === 'keep') return;
      generation++;
      pending = hovering = held = null;
      monitor();
      publish();
      run();
      return;
    }
    if (action === 'hover' && (pending?.action === 'keep' || busy?.action === 'keep')) return;
    hovering = action === 'hover';
    if (action === 'keep') fresh.delete(fx.settings);
    queue(action, goal, kind);
  }
  function receive({ data: result }) {
    if (closed) return;
    const job = busy;
    busy = null;
    if (!result) return run();
    if (job.audio && job.generation !== generation && (base || job.action === 'auto')) {
      latest ||= job.audio;
      // A new bar arrived under the pointer. Finish on the picture the user grabbed.
      if (base && pending) (finished[0] || pending).restore = recordings.get(node);
      return run();
    }
    if (job.audio) recordings.set(node, job.audio);
    if (job.cancelled || (job.generation !== generation && !job.audio && job.action !== 'keep')) return run();
    if (job.action === 'card') {
      cards = { ...cards, [job.kind]: result.envelope };
    } else if (job.action === 'preview' || job.action === 'hover') {
      held = result;
      monitor();
    } else {
      if (job.action === 'auto' || job.action === 'keep') {
        view?.checkpoint?.(fx.settings);
        writing = true;
        commit(store, track, id, result.params, job.action === 'auto', view?.defaults);
        writing = false;
        view?.checkpoint?.(fx.settings);
        gestures.set(fx.settings, { kind: result.kind, goal: result.goal, beats: result.clock?.beats, fitted: job.action === 'auto' });
        if (!view) return close();
        state.changed = false;
        state.fitted = job.action === 'auto';
      } else if (heard && job.audio?.complete) {
        // Bars of a song differ. Offer a new fit only while the level is far from the one the settings were made for.
        // The same goes for a loud part that is pressed far more than was asked for.
        state.changed = Math.abs(result.a.lufs - heard.lufs) > 3 || Math.abs(result.a.topDb - heard.topDb) > 3 ||
          result.drop > (gestures.get(fx.settings)?.goal.drop ?? Infinity) + 3;
      }
      base = result;
      // The first beat is only a glimpse, not a sound to compare with.
      if (job.action !== 'read' || !heard) heard = recordings.get(node)?.complete ? result.a : null;
      held = null;
      cards = {};
      waiting = [...kinds];
      monitor();
    }
    publish();
    run();
  }
  sessions.set(node, attach);
  try {
    unsubscribe = store.subscribe(() => {
      const next = effect();
      if (!next) return close();
      if (fx === next) return;
      const changed = next.settings !== fx.settings || next.presetId !== fx.presetId || next.bypass !== fx.bypass;
      fx = next;
      if (!changed || writing) return;
      if (!view) return close();
      if (busy?.action === 'keep') busy.cancelled = true;
      finished.length = 0;
      pending = hovering = held = before = null;
      state.fitted = false;
      monitor();
      queue('read');
    });
    detach = tapInput(node, audio => {
      // Stopping inside the first bar must not swap a whole bar for a scrap of it.
      const old = (latest?.complete && latest) || recordings.get(node);
      if (!audio.complete && old?.complete && (!audio.last || audio.channels[0].length < old.channels[0].length)) return;
      audio.complete ||= audio.last;
      if (!view && !audio.complete) return;
      audio.sound = soundOn(store.getState().mixerTracks, track);
      latest = audio;
      run();
    }, track === 'lab');
    latest = recordings.get(node);
    publish();
    run();
  } catch { fail(); }
  return close;
}
