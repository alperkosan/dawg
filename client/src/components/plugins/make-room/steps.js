/**
 * What this Dalgakıran changed on other channels, as far as it still stands. The truth is in the project: when somebody edits
 * the kick or moves the fader elsewhere, or takes it back, the step is no longer there.
 */
import commandManager from '@/lib/commands/CommandManager';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';

const LOOSE = new Set(['audioBuffer', 'multiSamples']);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const holds = (instrument, values) => Boolean(instrument) && Object.entries(values).every(([name, value]) => (LOOSE.has(name) ? name !== 'audioBuffer' || instrument[name] === value : same(instrument[name], value)));

/** Remembers with a step what it made (`after`), what was there (`before`) and how the song sounded (`was`). */
export function note(command, facts) { if (command) command.made = facts; return command; }

const stands = ({ made }, instruments, tracks) => {
  if (!made) return false;
  if (made.fader) { const track = tracks.find((t) => t.id === made.fader.trackId); return Boolean(track) && Math.abs((track.volume ?? 0) - made.fader.after) < 0.005; }
  return Object.entries(made.after).every(([id, values]) => holds(instruments.find((i) => i.id === id), values));
};

/** { kick, sound, fader }: the last standing step of each sort, and `first`: the earliest of them. */
export function standing(effectId, instruments = useInstrumentsStore.getState().instruments, tracks = useMixerStore.getState().mixerTracks) {
  const found = {};
  for (const command of commandManager.history) if (command.room === effectId && ['kick', 'sound', 'fader'].includes(command.does) && stands(command, instruments, tracks)) { found[command.does] = command; found.first ||= command; }
  return found;
}

/** Takes one of them back, whatever was done after it. It can be brought back like every other step. */
export function takeOne(command) {
  const at = commandManager.history.indexOf(command);
  if (at < 0) return false;
  commandManager.history.splice(at, 1);
  command.undo();
  commandManager.redoStack.push(command);
  return true;
}
