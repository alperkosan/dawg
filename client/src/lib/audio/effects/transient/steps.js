/** What an insert window changes in the project: a drag, a choice or a preset is one step on the list of the studio. */
import commandManager from '@/lib/commands/CommandManager';
import { useMixerStore } from '@/store/useMixerStore';
import { ENGINE } from './rules.js';
import { effectAt } from './study.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const put = ([trackId, effectId], values, options) => useMixerStore.getState().handleMixerEffectChange(trackId, effectId, values, null, options);

/** The effect as the project has it, to go back to */
export const memory = (at) => { const fx = effectAt(at); return fx && { settings: fx.settings, presetId: fx.presetId, presetName: fx.presetName }; };
/** A setting that was not there goes back to what the engine plays without it: a running parameter cannot be nothing. */
export function restore(at, { settings, presetId, presetName }, defaults = ENGINE) {
  const now = effectAt(at);
  if (!now) return;
  const missing = Object.keys(now.settings || {}).filter((key) => settings[key] === undefined);
  const values = { ...Object.fromEntries(missing.map((key) => [key, defaults[key]])), ...settings };
  const options = presetId === undefined ? { clearPreset: true } : { presetId, presetName };
  if (defaults !== ENGINE) options.restoreSettings = settings;
  put(at, values, options);
}

/** `before` came from `memory`; what stands now is the step. Nothing when nothing changed. */
export function step(at, before, defaults) {
  const after = memory(at);
  if (!before || !after || same(before, after)) return null;
  const name = defaults ? (effectAt(at)?.type === 'ModernReverb' ? 'Reverb' : 'Delay') : 'Transient';
  const command = { insertId: at[1], execute: () => restore(at, after, defaults), undo: () => restore(at, before, defaults), getDescription: () => name };
  commandManager.history.push(command);
  if (commandManager.history.length > commandManager.maxHistorySize) commandManager.history.shift();
  commandManager.redoStack = [];
  return command;
}
/** Takes back the last step of this insert, also when something else was edited after it */
export function takeBack(effectId, from = 'history', to = 'redoStack') {
  const list = commandManager[from], at = list.findLastIndex((c) => c.insertId === effectId);
  if (at < 0) return false;
  const [command] = list.splice(at, 1);
  if (from === 'history') command.undo(); else command.execute();
  commandManager[to].push(command);
  return true;
}
export const bringBack = (effectId) => takeBack(effectId, 'redoStack', 'history');
export const canTakeBack = (effectId) => commandManager.history.some((c) => c.insertId === effectId);
