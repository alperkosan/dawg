import { Command } from './Command';
import commandManager from './CommandManager';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { gestureNow } from '@/store/mixerHistory';

const PAUSE = 500; // ms: turns of the wheel closer than this belong together
const write = (id, key, value) => useInstrumentsStore.getState().updateInstrument(id, { [key]: value });

class RackLevelCommand extends Command {
  constructor(id, key, before, value) {
    super();
    Object.assign(this, { id, key, before, value });
  }

  execute() {
    write(this.id, this.key, this.value);
  }

  undo() {
    write(this.id, this.key, this.before);
  }

  getDescription() {
    return `Set ${this.key}`;
  }
}

/** The own volume ('rackVolume', dB) or pan ('rackPan') of a channel. All of one turn of the knob is one step to take back. */
export function setRackLevel(id, key, value) {
  const before = useInstrumentsStore.getState().instruments.find((each) => each.id === id)?.[key] ?? 0;
  if (value === before) return;
  const { press, down } = gestureNow(), last = commandManager.history.at(-1);
  const goesOn = last instanceof RackLevelCommand && last.id === id && last.key === key && !commandManager.redoStack.length
    && ((down && last.press === press) || Date.now() - last.at < PAUSE);
  if (goesOn) {
    Object.assign(last, { value, at: Date.now(), press });
    last.execute();
  } else commandManager.execute(Object.assign(new RackLevelCommand(id, key, before, value), { press }));
}
