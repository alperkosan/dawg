import { Command } from './Command';
import commandManager from './CommandManager';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { arranged, inRackOrder, stepped } from '@/lib/utils/channelOrder';

const PAUSE = 700; // ms: turns of the wheel and repeats of a key closer than this are one step back
const orderNow = () => { const { instruments, channelOrder } = useInstrumentsStore.getState(); return inRackOrder(instruments, channelOrder).map(({ id }) => id); };

class MoveChannelsCommand extends Command {
  constructor(ids, before, after) {
    super();
    Object.assign(this, { ids: [...ids].sort().join('\n'), before, after });
  }

  execute() {
    useInstrumentsStore.setState({ channelOrder: arranged(orderNow(), this.after) });
  }

  undo() {
    useInstrumentsStore.setState({ channelOrder: arranged(orderNow(), this.before) });
  }

  getDescription() {
    return 'Move channels';
  }
}

/** Channels one place up (-1) or down (1) in the rack. False if they stand at the end already. */
export function moveChannels(ids, by) {
  const before = orderNow(), after = stepped(before, ids, by);
  if (after.every((id, i) => id === before[i])) return false;
  const move = new MoveChannelsCommand(ids, before, after), last = commandManager.history.at(-1);
  if (last instanceof MoveChannelsCommand && last.ids === move.ids && !commandManager.redoStack.length && Date.now() - last.at < PAUSE) {
    Object.assign(last, { after, at: Date.now() });
    last.execute();
  } else commandManager.execute(move);
  return true;
}
