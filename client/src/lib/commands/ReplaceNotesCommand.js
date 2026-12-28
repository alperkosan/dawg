import { Command } from './Command';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import EventBus from '../core/EventBus.js';

/** Swaps the notes of several channels in one pattern as a single undo step. */
export class ReplaceNotesCommand extends Command {
  /** @param {{ instrumentId: string, notes: object[] }[]} channels the notes each channel should end up with */
  constructor(patternId, channels, description) {
    super();
    this.patternId = patternId;
    this.description = description;
    const pattern = useArrangementStore.getState().patterns[patternId];
    this.changes = channels.map(({ instrumentId, notes }) => ({ instrumentId, before: pattern.data[instrumentId] || [], after: notes }));
  }

  execute() {
    this._swap('before', 'after');
  }

  undo() {
    this._swap('after', 'before');
  }

  /** Only the notes of this command go: whatever was written since stays. */
  _swap(from, to) {
    const { patterns, updatePatternNotes } = useArrangementStore.getState();
    const pattern = patterns[this.patternId];
    if (!pattern) return;

    const patternId = this.patternId;
    this.changes.forEach(({ instrumentId, [from]: gone, [to]: added }) => {
      const replaced = new Set([...gone, ...added].map((note) => note.id));
      const others = (pattern.data[instrumentId] || []).filter((note) => !replaced.has(note.id));
      updatePatternNotes(patternId, instrumentId, [...others, ...added]);
      gone.forEach((note) => EventBus.emit('NOTE_REMOVED', { patternId, instrumentId, noteId: note.id, note }));
      if (added.length) EventBus.emit('NOTES_ADDED', { patternId, instrumentId, notes: added });
    });
    usePlaybackStore.getState().updateLoopLength();
  }

  getDescription() {
    return this.description;
  }
}
