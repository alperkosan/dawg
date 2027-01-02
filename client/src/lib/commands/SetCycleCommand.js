import { Command } from './Command';
import { withCycle } from '@/lib/audio/rowCycles';
import { useArrangementStore } from '@/store/useArrangementStore';

/** After how many steps rows of a pattern repeat by themselves; null: with the pattern. `pad`: only this pad of a kit. */
export class SetCycleCommand extends Command {
  constructor(patternId, ids, steps, pad = null) {
    super();
    const { cycles } = useArrangementStore.getState().patterns[patternId]?.settings || {};
    Object.assign(this, { patternId, ids, before: cycles, after: ids.reduce((all, id) => withCycle(all, id, steps, pad), cycles) });
  }

  get changes() { return JSON.stringify(this.before) !== JSON.stringify(this.after); }

  _set(to) {
    const { patterns, setPatternCycles } = useArrangementStore.getState(), now = { ...patterns[this.patternId]?.settings?.cycles };
    // Only its own rows: another one may have been changed by somebody else since
    for (const id of this.ids) if (to?.[id] === undefined) delete now[id]; else now[id] = to[id];
    setPatternCycles(this.patternId, now);
  }

  execute() { this._set(this.after); }
  undo() { this._set(this.before); }
  getDescription() { return 'Row length'; }
}
