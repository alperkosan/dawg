import commandManager from '@/lib/commands/CommandManager';
import { ReplaceNotesCommand } from '@/lib/commands/ReplaceNotesCommand';
import { copyNotes, sameNotes } from '@/lib/utils/noteClipboard';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useNoteClipboardStore } from '@/store/useNoteClipboardStore';

const activePattern = () => {
  const { activePatternId, patterns } = useArrangementStore.getState();
  return patterns[activePatternId] ? { id: activePatternId, data: patterns[activePatternId].data } : null;
};

/** The channels that exist, top to bottom as in the rack. */
const inRackOrder = (ids) => {
  const { instruments, channelOrder } = useInstrumentsStore.getState();
  const place = (id) => {
    const at = channelOrder.indexOf(id);
    return at < 0 ? instruments.length : at;
  };
  return ids.filter((id) => instruments.some((inst) => inst.id === id)).sort((a, b) => place(a) - place(b));
};

const notesOf = (ids) => {
  const data = activePattern()?.data ?? {};
  return inRackOrder(ids).map((instrumentId) => ({ instrumentId, notes: data[instrumentId] || [] }));
};

const filled = (channels) => channels.filter((channel) => channel.notes.length);

/** All of these return how many channels they touched. */
export const copyChannels = (ids) => {
  const channels = notesOf(ids);
  useNoteClipboardStore.getState().copy(channels);
  return filled(channels).length;
};

export const clearChannels = (ids, description = 'Clear notes') => {
  const channels = filled(notesOf(ids));
  if (channels.length) {
    commandManager.execute(new ReplaceNotesCommand(activePattern().id, channels.map(({ instrumentId }) => ({ instrumentId, notes: [] })), description));
  }
  return channels.length;
};

export const cutChannels = (ids) => {
  copyChannels(ids);
  return clearChannels(ids, 'Cut notes');
};

/**
 * One copied channel goes to every target; several go to themselves when the same channels are the target
 * (another pattern), or else pair up from top to bottom. The target's own notes are replaced.
 */
export const pasteChannels = (ids) => {
  const pattern = activePattern();
  const { channels } = useNoteClipboardStore.getState();
  const targets = inRackOrder(ids.length ? ids : channels.map((channel) => channel.instrumentId));
  if (!pattern || !channels.length) return { pasted: 0, same: 0 };

  const byId = new Map(channels.map((channel) => [channel.instrumentId, channel.notes]));
  const toThemselves = targets.every((id) => byId.has(id));
  const pairs = filled(targets.map((instrumentId, i) => ({
    instrumentId,
    notes: (toThemselves ? byId.get(instrumentId) : channels[channels.length === 1 ? 0 : i]?.notes) ?? []
  })));

  const changed = pairs.filter(({ instrumentId, notes }) => !sameNotes(notes, pattern.data[instrumentId] || []));
  if (changed.length) {
    commandManager.execute(new ReplaceNotesCommand(pattern.id, changed.map(({ instrumentId, notes }) => ({ instrumentId, notes: copyNotes(notes) })), 'Paste notes'));
  }
  return { pasted: changed.length, same: pairs.length - changed.length };
};
