import { Command } from './Command';
import { useArrangementStore } from '@/store/useArrangementStore';

/** Another name for a pattern, as a step of the rack. */
export class RenamePatternCommand extends Command {
  constructor(patternId, name) {
    super();
    Object.assign(this, { id: patternId, from: useArrangementStore.getState().patterns[patternId].name, to: name });
  }

  execute() {
    useArrangementStore.getState().renamePattern(this.id, this.to);
  }

  undo() {
    useArrangementStore.getState().renamePattern(this.id, this.from);
  }

  getDescription() {
    return `Rename pattern to ${this.to}`;
  }
}
