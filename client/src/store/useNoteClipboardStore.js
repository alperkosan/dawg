import { create } from 'zustand';

/** One clipboard for the piano roll and the channel rack: copied in one, pasted in the other, across instruments and patterns. */
export const useNoteClipboardStore = create((set) => ({
  channels: [], // [{ instrumentId, notes }], top to bottom as in the rack
  copy: (channels) => {
    if (channels.some((channel) => channel.notes.length)) set({ channels });
  }
}));
