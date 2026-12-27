/** What the window of a Limiter changes in the project: a drag, a choice or a preset is one step on the list of the studio. */
import commandManager from '@/lib/commands/CommandManager';
import { useMixerStore } from '@/store/useMixerStore';
import { ENGINE } from './rules.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const effectAt = ([trackId, effectId]) => useMixerStore.getState().mixerTracks.find((t) => t.id === trackId)?.insertEffects?.find((fx) => fx.id === effectId);
export const put = ([trackId, effectId], values, options) => useMixerStore.getState().handleMixerEffectChange(trackId, effectId, values, null, options);

/** The effect as the project has it, to go back to */
export const memory = (at) => { const fx = effectAt(at); return fx && { settings: fx.settings, presetId: fx.presetId, presetName: fx.presetName }; };
/** A setting that was not there goes back to what the engine plays without it: a running parameter cannot be nothing. */
function restore(at, { settings, presetId, presetName }) {
  const now = effectAt(at);
  if (now) put(at, { ...Object.fromEntries(Object.keys(now.settings).filter((key) => settings[key] === undefined).map((key) => [key, ENGINE[key]])), ...settings }, presetId === undefined ? { clearPreset: true } : { presetId, presetName });
}

/** `before` came from `memory`; what stands now is the step. Nothing when nothing changed. */
export function step(at, before) {
  const after = memory(at);
  if (!before || !after || same(before, after)) return null;
  const command = { limiter: at[1], execute: () => restore(at, after), undo: () => restore(at, before), getDescription: () => 'Limiter' };
  commandManager.history.push(command);
  if (commandManager.history.length > commandManager.maxHistorySize) commandManager.history.shift();
  commandManager.redoStack = [];
  return command;
}
/** Takes back the last step of this Limiter, also when something else was edited after it */
export function takeBack(effectId, from = 'history', to = 'redoStack') {
  const list = commandManager[from], at = list.findLastIndex((c) => c.limiter === effectId);
  if (at < 0) return false;
  const [command] = list.splice(at, 1);
  if (from === 'history') command.undo(); else command.execute();
  commandManager[to].push(command);
  return true;
}
export const bringBack = (effectId) => takeBack(effectId, 'redoStack', 'history');
export const canTakeBack = (effectId) => commandManager.history.some((c) => c.limiter === effectId);
