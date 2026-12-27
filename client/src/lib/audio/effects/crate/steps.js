/** What a Crate changes in the project: every choice is one step on the list of the studio, however it was made. */
import commandManager from '@/lib/commands/CommandManager';
import { useMixerStore } from '@/store/useMixerStore';
import { fitted } from './discs.js';
import { hear } from './listen.js';

export { plays } from './listen.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const effectAt = ([trackId, effectId]) => useMixerStore.getState().mixerTracks.find((t) => t.id === trackId)?.insertEffects?.find((fx) => fx.id === effectId);
export const put = ([trackId, effectId], values, options) => useMixerStore.getState().handleMixerEffectChange(trackId, effectId, values, null, options);

/** The effect as the project has it, to go back to. */
export const memory = (at) => { const fx = effectAt(at); return fx && { settings: fx.settings, presetId: fx.presetId, presetName: fx.presetName }; };

/** All of it back, also that something was not there. A channel that was listened to since stays listened to. */
function restore(at, { settings, presetId, presetName }) {
  const now = effectAt(at);
  if (!now) return;
  const known = !settings.fit && now.settings.fit && fitted(settings, now.settings.fit), next = { ...settings, ...known };
  put(at, { ...Object.fromEntries(Object.keys(now.settings).map((key) => [key, undefined])), ...next }, presetId === undefined ? { clearPreset: true } : { presetId, presetName });
}

/** `before` came from `memory`; what stands now is the step. Nothing when nothing changed. */
export function step(at, before) {
  const after = memory(at);
  if (!before || !after || same(before, after)) return null;
  const command = { crate: at[1], after, execute: () => restore(at, command.after), undo: () => restore(at, before), getDescription: () => 'Crate' };
  commandManager.history.push(command);
  if (commandManager.history.length > commandManager.maxHistorySize) commandManager.history.shift();
  commandManager.redoStack = [];
  return command;
}
/** Takes back the last step of this Crate, also when something else was edited after it. */
export function takeBack(effectId, from = 'history', to = 'redoStack') {
  const list = commandManager[from], at = list.findLastIndex((c) => c.crate === effectId);
  if (at < 0) return false;
  const [command] = list.splice(at, 1);
  if (from === 'history') command.undo(); else command.execute();
  commandManager[to].push(command);
  return true;
}
export const bringBack = (effectId) => takeBack(effectId, 'redoStack', 'history');
export const canTakeBack = (effectId) => commandManager.history.some((c) => c.crate === effectId);

const heard = new Map(); // effect -> the last sound that arrived there
export const soundAt = (effectId) => heard.get(effectId) || null;

/** Listens to the channel once. The sound stays at hand while a window may want it. */
export async function listen(at) {
  try {
    const sound = await hear(at);
    if (sound) heard.set(at[1], sound);
    while (heard.size > 4) heard.delete(heard.keys().next().value);
    return sound;
  } catch (error) { console.warn('Crate could not listen to its channel:', error); return null; }
}

/** The level of the record on this channel. It belongs to the choice that was just made, so it is no step of its own. */
export async function settle(at) {
  const sound = await listen(at), fx = effectAt(at), news = sound && fx && fitted(fx.settings, sound.fit);
  if (!news) return;
  const last = commandManager.history.findLast((c) => c.crate === at[1]), made = last && same(last.after, memory(at));
  put(at, news);
  if (made) last.after = memory(at); // done again, it is as loud as it was
}
