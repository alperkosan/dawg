import { Command } from './Command';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import EventBus from '../core/EventBus.js';

/**
 * Bir notayı silen ve bu işlemi geri alabilen komut.
 */
export class DeleteNoteCommand extends Command {
  constructor(instrumentId, noteToDelete) {
    super();
    this.instrumentId = instrumentId;
    this.note = noteToDelete; // Geri alabilmek için silinen notayı sakla
  }

  /**
   * Notayı state'ten kaldırır.
   */
  execute() {
    const activePatternId = this.patternId || useArrangementStore.getState().activePatternId; // once more: where it was done
    if (!activePatternId || !this.note) return;
    this.patternId = activePatternId;

    const pattern = useArrangementStore.getState().patterns[activePatternId];
    if (!pattern) return;
    const currentNotes = pattern.data[this.instrumentId] || [];
    const newNotes = currentNotes.filter(note => note.id !== this.note.id);

    useArrangementStore.getState().updatePatternNotes(activePatternId, this.instrumentId, newNotes);
    usePlaybackStore.getState().updateLoopLength();

    EventBus.emit('NOTE_REMOVED', {
      patternId: activePatternId,
      instrumentId: this.instrumentId,
      noteId: this.note.id,
      note: this.note
    });
  }

  /**
   * Silinen notayı state'e geri ekler.
   */
  undo() {
    const targetPatternId = this.patternId || useArrangementStore.getState().activePatternId;
    const pattern = useArrangementStore.getState().patterns[targetPatternId];
    if (!targetPatternId || !pattern || !this.note) return;

    const currentNotes = pattern.data[this.instrumentId] || [];
    const newNotes = [...currentNotes, this.note];

    useArrangementStore.getState().updatePatternNotes(targetPatternId, this.instrumentId, newNotes);
    usePlaybackStore.getState().updateLoopLength();

    EventBus.emit('NOTE_ADDED', {
      patternId: targetPatternId,
      instrumentId: this.instrumentId,
      note: this.note
    });
  }

  getDescription() {
    return `Delete note from instrument ${this.instrumentId}`;
  }
}