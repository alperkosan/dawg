import { useCallback, useEffect, useMemo } from 'react';
import { PANEL_IDS } from '@/config/constants';
import commandManager from '@/lib/commands/CommandManager';
import { CloneChannelsCommand } from '@/lib/commands/CloneChannelsCommand';
import { RemoveChannelCommand } from '@/lib/commands/RemoveChannelCommand';
import { SetCycleCommand } from '@/lib/commands/SetCycleCommand';
import { ShiftStepsCommand } from '@/lib/commands/ShiftStepsCommand';
import { canRedoFrom, canUndoFrom, redoMixerFrom, undoMixerFrom, useMixerHistory } from '@/store/mixerHistory';
import ShortcutManager, { SHORTCUT_PRIORITY } from '@/lib/core/ShortcutManager';
import { activePanel } from '@/lib/utils/windowManager';
import { useToast } from '@/providers/ToastProvider';
import { replaceSound } from '@/services/drumKits';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { translate } from '@/store/useLocaleStore';
import { useNoteClipboardStore } from '@/store/useNoteClipboardStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { clearChannels, copyChannels, cutChannels, pasteChannels } from '../channelClipboard';

const TOAST_MS = 2200;

/**
 * Copy, cut, paste and clear the notes of whole channels without opening the piano roll.
 * The keys belong to the rack while it is the window touched last.
 */
export const useChannelEditing = (moveRow, rename, showRows) => {
  const { showToast } = useToast();
  const say = useCallback((key, values) => showToast(translate(key, values), 'info', TOAST_MS), [showToast]);

  const editing = useMemo(() => {
    const tell = (key) => (ids) => {
      const count = { copied: copyChannels, cut: cutChannels, cleared: clearChannels }[key](ids);
      say(count ? `rack.${key}` : 'rack.noNotes', { count });
    };
    return {
      copy: tell('copied'),
      cut: tell('cut'),
      clear: tell('cleared'),
      cycle: (ids, steps) => {
        const command = new SetCycleCommand(useArrangementStore.getState().activePatternId, ids, steps);
        if (command.changes) commandManager.execute(command);
      },
      shift: (ids, by) => {
        const command = new ShiftStepsCommand(useArrangementStore.getState().activePatternId, ids, by);
        if (command.channels.length) commandManager.execute(command);
        else say('rack.noNotes');
      },
      clone: (ids, notes = false) => {
        const { channelOrder } = useInstrumentsStore.getState();
        const command = new CloneChannelsCommand(channelOrder.filter((id) => ids.includes(id)), { notes });
        if (!command.clones.length) return;
        commandManager.execute(command);
        showRows?.(command.ids, 1);
        const count = command.clones.length;
        say(count > 1 ? 'rack.clonedMany' : 'rack.cloned', { count, name: command.clones[0].instrument.name });
      },
      /** `chosen`: what the instrument picker gives, or a sample */
      replace: async (id, chosen, newName) => {
        const name = newName || useInstrumentsStore.getState().instruments.find((each) => each.id === id)?.name;
        if (!name) return;
        if (await replaceSound(id, chosen, name)) say('rack.replaced', { name });
        else showToast(translate('rack.replacedDry', { name }), 'info', 5000);
      },
      remove: ({ id, name }) => {
        commandManager.execute(new RemoveChannelCommand(id));
        say('rack.removed', { name });
      },
      paste: (ids) => {
        const { pasted, same } = pasteChannels(ids);
        say(pasted ? 'rack.pasted' : same ? 'rack.sameNotes' : 'rack.nothingToPaste', { count: pasted });
      }
    };
  }, [say, showToast, showRows]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (activePanel(usePanelsStore.getState()) !== PANEL_IDS.CHANNEL_RACK) return false;
      const { selectedChannels, channelOrder, clearChannelSelection } = useInstrumentsStore.getState();
      const key = e.key.toLowerCase();
      const some = selectedChannels.length > 0;
      let act = null;

      if (e.altKey && e.code === 'KeyC' && !e.ctrlKey && !e.metaKey) { // by its place: on a Mac Alt+C writes ç
        act = some && (() => editing.clone(selectedChannels, e.shiftKey));
      } else if (e.altKey) {
        const by = { arrowup: -1, arrowdown: 1 }[key];
        if (!by || !some || e.ctrlKey || e.metaKey || e.shiftKey || !moveRow) return false;
        e.preventDefault();
        moveRow(selectedChannels[0], by);
        return true;
      }

      if (e.ctrlKey || e.metaKey) {
        const redo = key === 'y' || (key === 'z' && e.shiftKey);
        // The volume, pan and route of a row are the mixer's: the last thing moved here goes back first
        if (redo) act = (commandManager.redoStack.length || canRedoFrom(PANEL_IDS.CHANNEL_RACK)(useMixerHistory.getState())) && (() => redoMixerFrom(PANEL_IDS.CHANNEL_RACK, commandManager.redoStack.at(-1)?.undoneAt) || commandManager.redo());
        else if (e.shiftKey && !e.altKey && ['arrowleft', 'arrowright'].includes(key)) act = some && (() => editing.shift(selectedChannels, key === 'arrowleft' ? -1 : 1));
        else if (e.shiftKey) return false;
        else if (key === 'z') act = (commandManager.history.length || canUndoFrom(PANEL_IDS.CHANNEL_RACK)(useMixerHistory.getState())) && (() => undoMixerFrom(PANEL_IDS.CHANNEL_RACK, commandManager.history.at(-1)?.at) || commandManager.undo());
        else if (key === 'a') act = () => useInstrumentsStore.setState({ selectedChannels: [...channelOrder] });
        else if (key === 'c') act = some && (() => editing.copy(selectedChannels));
        else if (key === 'x') act = some && (() => editing.cut(selectedChannels));
        else if (key === 'v') act = useNoteClipboardStore.getState().channels.length && (() => editing.paste(selectedChannels));
      } else if (!e.shiftKey && some) {
        if (key === 'delete' || key === 'backspace') act = () => editing.clear(selectedChannels);
        else if (key === 'escape') act = clearChannelSelection;
        else if (key === 'f2' && rename) act = () => rename(selectedChannels.at(-1));
      }

      if (!act) return false;
      e.preventDefault();
      if (!e.repeat || key === 'z' || key === 'y') act();
      return true;
    };
    ShortcutManager.registerContext('CHANNEL_RACK', SHORTCUT_PRIORITY.CONTEXTUAL + 2, { onKeyDown });
    return () => ShortcutManager.unregisterContext('CHANNEL_RACK');
  }, [editing, moveRow, rename]);

  return editing;
};
