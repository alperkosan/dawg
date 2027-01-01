import { Command } from './Command';
import { useArrangementStore } from '@/store/useArrangementStore';
import EventBus from '../core/EventBus.js';

/** How loud some hits of a channel are. While a hand still moves it, `hear` tries a value; `execute` makes the last one a step. */
export class SetVelocityCommand extends Command {
  constructor(patternId, instrumentId, notes) {
    super();
    Object.assign(this, { patternId, instrumentId, before: new Map(notes.map((note) => [note.id, note.velocity])) });
  }

  hear(velocity) {
    this.velocity = velocity;
    this._set(() => velocity);
  }

  execute() {
    this._set(() => this.velocity);
  }

  undo() {
    this._set((id) => this.before.get(id));
  }

  _set(of) {
    const { patterns, updatePatternNotes } = useArrangementStore.getState(), { patternId, instrumentId } = this;
    const changed = [];
    const notes = (patterns[patternId]?.data[instrumentId] || []).map((note) => {
      if (!this.before.has(note.id) || note.velocity === of(note.id)) return note;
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
    return `Set velocity to ${this.velocity}`;
  }
}
