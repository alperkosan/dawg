import { create } from 'zustand';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { getMIDIDeviceManager } from '@/lib/midi/MIDIDeviceManager';
import { MidiLiveInput } from '@/lib/midi/MidiLiveInput';
import { useInstrumentsStore } from './useInstrumentsStore';
import { usePanelsStore } from './usePanelsStore';

const STORAGE_KEY = 'dawg_midi_keyboard';

let live = null;

/**
 * The keyboard plays the instrument that was touched last: opened in the piano roll or
 * in its own window, or selected in the channel rack.
 */
export const pickMidiTarget = (instruments, touchedId) => instruments.find((inst) => inst.id === touchedId) || instruments[0] || null;

const touch = (id) => { if (id) useMidiInputStore.setState({ touchedId: id }); };

const connect = () => {
  if (live) return;
  const engine = () => AudioEngineGlobal.get();
  const { pianoRollInstrumentId, instrumentEditorId } = usePanelsStore.getState();
  touch(pianoRollInstrumentId || instrumentEditorId || useInstrumentsStore.getState().selectedChannels.at(-1));

  usePanelsStore.subscribe((state, before) => {
    for (const key of ['pianoRollInstrumentId', 'instrumentEditorId']) {
      if (state[key] !== before[key]) touch(state[key]);
    }
  });
  useInstrumentsStore.subscribe((state, before) => {
    if (state.selectedChannels.length > before.selectedChannels.length) touch(state.selectedChannels.at(-1));
  });
  // A take is written to the piano roll's instrument, so that is what should sound
  window.addEventListener('midi:countInStart', () => touch(usePanelsStore.getState().pianoRollInstrumentId));

  const manager = getMIDIDeviceManager();
  live = new MidiLiveInput({
    manager,
    getTarget: () => pickMidiTarget(useInstrumentsStore.getState().instruments, useMidiInputStore.getState().touchedId)?.id ?? null,
    noteOn: (id, pitch, velocity) => engine()?.auditionNoteOn(id, pitch, velocity),
    noteOff: (id, pitch) => engine()?.auditionNoteOff(id, pitch)
  });
  manager.subscribe((event) => {
    if (event.type === 'deviceStateChange') useMidiInputStore.setState({ inputs: inputNames(manager) });
  });
};

// Linux always offers a "Midi Through" port that is not a keyboard
const inputNames = (manager) => manager.getInputDevices().map((device) => device.name).filter((name) => !/^midi through/i.test(name));

/** status: off | on | blocked (permission refused) | unsupported */
export const useMidiInputStore = create((set) => ({
  status: 'off',
  inputs: [],
  touchedId: null,

  setEnabled: async (enabled) => {
    localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
    const manager = getMIDIDeviceManager();
    if (!enabled) {
      live?.stop();
      manager.setListening(false);
      set({ status: 'off' });
      return;
    }
    if (!navigator.requestMIDIAccess) {
      set({ status: 'unsupported' });
      return;
    }
    if (!(await manager.initialize())) {
      set({ status: 'blocked' });
      return;
    }
    if (localStorage.getItem(STORAGE_KEY) !== 'on') return; // switched off while the browser asked
    connect();
    manager.setListening(true);
    live.start();
    set({ status: 'on', inputs: inputNames(manager) });
  },

  /** On start: only when it was on and the browser will not have to ask again */
  restore: async () => {
    if (localStorage.getItem(STORAGE_KEY) !== 'on') return;
    const permission = await navigator.permissions?.query({ name: 'midi' }).catch(() => null);
    if (permission?.state === 'granted') await useMidiInputStore.getState().setEnabled(true);
  }
}));
