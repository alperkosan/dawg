import { Command } from './Command';
import { calculatePatternLoopLength } from '@/lib/utils/patternUtils';
import { cellOf } from '@/lib/utils/stepCells';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import EventBus from '../core/EventBus.js';

/**
 * Notes that were shifted, and what they were before the first shift. A held note that reaches past the end of the pattern is
 * cut there, or the pattern would grow by a bar; counted from the first notes it has its length again when it is moved back.
 */
const origins = new WeakMap();

function shifted(notes, by, length) {
  const known = origins.get(notes), from = known?.length === length ? known : { notes, by: 0, length };
  const total = (from.by + by) % length;
  const next = total === 0 ? from.notes : from.notes.map((note) => {
    const cell = cellOf(note), late = (note.startTime ?? note.time ?? 0) - cell;
    const time = Math.max(0, Math.round(((((cell + total) % length) + length) % length + late) * 1000) / 1000);
    const moved = { ...note, time, ...(note.startTime !== undefined && { startTime: time }) };
    const room = length - time, hit = note.visualLength === 1 && note.length !== 1; // a hit of the steps counts as its step
    if (!hit && (note.visualLength ?? note.length ?? 1) > room) {
      moved.length = room;
      if (note.visualLength !== undefined) moved.visualLength = room;
    }
    return moved;
  });
  if (next !== from.notes) origins.set(next, { ...from, by: total });
  return next;
}

/** The notes of channels some steps later or earlier. What goes out at one end of the pattern comes in at the other. */
export class ShiftStepsCommand extends Command {
  constructor(patternId, instrumentIds, by) {
    super();
    const pattern = useArrangementStore.getState().patterns[patternId];
    const length = calculatePatternLoopLength(pattern);
    Object.assign(this, { patternId, by, whole: pattern });
    this.channels = instrumentIds.filter((id) => pattern?.data[id]?.length)
      .map((id) => ({ id, before: pattern.data[id], after: shifted(pattern.data[id], by, length) }));
  }

  execute() {
    this._put('before', 'after');
    this.done = useArrangementStore.getState().patterns[this.patternId];
  }

  undo() {
    const { patterns } = useArrangementStore.getState();
    this._put('after', 'before');
    // Nothing else was written: the pattern is again what it was, also in how its length is kept
    if (patterns[this.patternId] === this.done) useArrangementStore.setState(({ patterns: now }) => ({ patterns: { ...now, [this.patternId]: this.whole } }));
  }

  _put(from, to) {
    const { patterns, setPatternData } = useArrangementStore.getState(), { patternId } = this, pattern = patterns[patternId];
    if (!pattern) return;
    const notes = this.channels.map(({ id, [from]: gone, [to]: added }) => {
      if (pattern.data[id] === gone) return [id, added];
      const ours = new Set(gone.map((note) => note.id)); // written since: that stays
      return [id, [...(pattern.data[id] || []).filter((note) => !ours.has(note.id)), ...added]];
    });
    // The pattern is as long as before, also when its last bar is empty now
    setPatternData({ [patternId]: { ...pattern.data, ...Object.fromEntries(notes) } }, { [patternId]: calculatePatternLoopLength(pattern) });
    for (const { id: instrumentId, [from]: gone, [to]: added } of this.channels) {
      gone.forEach((note) => EventBus.emit('NOTE_REMOVED', { patternId, instrumentId, noteId: note.id, note }));
      EventBus.emit('NOTES_ADDED', { patternId, instrumentId, notes: added });
    }
    usePlaybackStore.getState().updateLoopLength();
  }

  getDescription() {
    return `Shift steps by ${this.by}`;
  }
}
