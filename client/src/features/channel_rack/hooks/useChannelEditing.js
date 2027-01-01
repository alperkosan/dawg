import { useCallback, useEffect, useMemo } from 'react';
import { PANEL_IDS } from '@/config/constants';
import commandManager from '@/lib/commands/CommandManager';
import { RemoveChannelCommand } from '@/lib/commands/RemoveChannelCommand';
import { canRedoFrom, canUndoFrom, redoMixerFrom, undoMixerFrom, useMixerHistory } from '@/store/mixerHistory';
import ShortcutManager, { SHORTCUT_PRIORITY } from '@/lib/core/ShortcutManager';
import { activePanel } from '@/lib/utils/windowManager';
import { useToast } from '@/providers/ToastProvider';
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
export const useChannelEditing = (moveRow, rename) => {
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
      remove: ({ id, name }) => {
        commandManager.execute(new RemoveChannelCommand(id));
        say('rack.removed', { name });
      },
      paste: (ids) => {
        const { pasted, same } = pasteChannels(ids);
        say(pasted ? 'rack.pasted' : same ? 'rack.sameNotes' : 'rack.nothingToPaste', { count: pasted });
      }
    };
  }, [say]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (activePanel(usePanelsStore.getState()) !== PANEL_IDS.CHANNEL_RACK) return false;
      const { selectedChannels, channelOrder, clearChannelSelection } = useInstrumentsStore.getState();
      const key = e.key.toLowerCase();
      const some = selectedChannels.length > 0;
      let act = null;

      if (e.altKey) {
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
