import { Command } from './Command';
import { useArrangementStore } from '@/store/useArrangementStore';
import { velocityOf } from '../utils/velocity.js';
import EventBus from '../core/EventBus.js';

/**
 * How loud some hits of a channel are. While a hand still moves it, `hear` tries a value; `execute` makes the last one a step.
 * One value for all of them, or a Map from the id of a note to its own; a note that is not in there is left alone.
 */
export class SetVelocityCommand extends Command {
  constructor(patternId, instrumentId, notes) {
    super();
    Object.assign(this, { patternId, instrumentId, before: new Map(notes.map((note) => [note.id, note.velocity])) });
  }

  hear(velocity) {
    this.velocity = velocity;
    this.execute();
  }

  /** Is any of them another one than before? */
  get changes() {
    return this.velocity !== undefined && [...this.before].some(([id, velocity]) => this._takes(id) && this._to(id) !== Math.round(velocityOf({ velocity })));
  }

  execute() {
    this._set((id) => this._to(id));
  }

  undo() {
    this._set((id) => this.before.get(id));
  }

  _takes(id) {
    return this.before.has(id) && (!(this.velocity instanceof Map) || this.velocity.has(id));
  }

  _to(id) {
    return this.velocity instanceof Map ? this.velocity.get(id) : this.velocity;
  }

  _set(of) {
    const { patterns, updatePatternNotes } = useArrangementStore.getState(), { patternId, instrumentId } = this;
    const changed = [];
    const notes = (patterns[patternId]?.data[instrumentId] || []).map((note) => {
      if (!this._takes(note.id) || note.velocity === of(note.id)) return note;
      const next = { ...note, velocity: of(note.id) };
      if (next.velocity === undefined) delete next.velocity;
      changed.push({ note: next, oldNote: note });
      return next;
    });
    if (!changed.length) return;
    updatePatternNotes(patternId, instrumentId, notes);
    for (const { note, oldNote } of changed) EventBus.emit('NOTE_MODIFIED', { patternId, instrumentId, note, oldNote });
  }

  getDescription() {
    return 'Set velocity';
  }
}
