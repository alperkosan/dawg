import { create } from 'zustand';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { getMIDIDeviceManager } from '@/lib/midi/MIDIDeviceManager';
import { MidiLiveInput } from '@/lib/midi/MidiLiveInput';
import { TypingKeyboard } from '@/lib/midi/typingKeyboard';
import ShortcutManager, { SHORTCUT_PRIORITY } from '@/lib/core/ShortcutManager';
import { loadPianoRollPrefs } from '@/features/piano_roll_v7/lib/pianoRollPrefs';
import { useInstrumentsStore } from './useInstrumentsStore';
import { usePanelsStore } from './usePanelsStore';
import { usePlaybackStore } from './usePlaybackStore';

const STORAGE_KEY = 'dawg_midi_keyboard';

let live = null;
let following = false;
let typing = null;

/**
 * Keyboards, plugged in or typed on, play the instrument that was touched last: opened in the
 * piano roll or in its own window, brought to the front there, or selected in the channel rack.
 */
export const pickMidiTarget = (instruments, touchedId) => instruments.find((inst) => inst.id === touchedId) || instruments[0] || null;

const touch = (id) => { if (id) useMidiInputStore.setState({ touchedId: id }); };

const WINDOWS = { 'piano-roll': 'pianoRollInstrumentId', 'instrument-editor': 'instrumentEditorId' };

export const followTouchedInstrument = () => {
  if (following) return;
  following = true;
  const { pianoRollInstrumentId, instrumentEditorId } = usePanelsStore.getState();
  touch(pianoRollInstrumentId || instrumentEditorId || useInstrumentsStore.getState().selectedChannels.at(-1));

  usePanelsStore.subscribe((state, before) => {
    for (const key of Object.values(WINDOWS)) {
      if (state[key] !== before[key]) touch(state[key]);
    }
    const front = state.panelStack.at(-1);
    if (front !== before.panelStack.at(-1) && WINDOWS[front]) touch(state[WINDOWS[front]]);
  });
  useInstrumentsStore.subscribe((state, before) => {
    if (state.selectedChannels === before.selectedChannels) return;
    const added = state.selectedChannels.filter((id) => !before.selectedChannels.includes(id));
    if (added.length === 1) touch(added[0]);
  });
  // A take is written to the piano roll's instrument, so that is what should sound
  window.addEventListener('midi:countInStart', () => touch(usePanelsStore.getState().pianoRollInstrumentId));
};

const engine = () => AudioEngineGlobal.get();
const getTarget = () => pickMidiTarget(useInstrumentsStore.getState().instruments, useMidiInputStore.getState().touchedId)?.id ?? null;

const TYPED_VELOCITY = 100;

/** "Play notes by typing" works anywhere in the studio, not only in the piano roll. */
export const startTypingKeyboard = () => {
  if (typing) return;
  followTouchedInstrument();
  // The recorder and the keys on screen listen to these
  const tell = (name, instrumentId, pitch) =>
    window.dispatchEvent(new CustomEvent(name, { detail: { instrumentId, pitch, velocity: TYPED_VELOCITY } }));
  typing = new TypingKeyboard({
    getTarget,
    getSettings: () => loadPianoRollPrefs().keyboardPianoSettings,
    hasPads: (id) => Boolean(useInstrumentsStore.getState().instruments.find((inst) => inst.id === id)?.pads),
    noteOn: (id, pitch) => {
      engine()?.auditionNoteOn(id, pitch, TYPED_VELOCITY / 127);
      tell('midi:keyboardNoteOn', id, pitch);
    },
    noteOff: (id, pitch) => {
      engine()?.auditionNoteOff(id, pitch);
      tell('midi:keyboardNoteOff', id, pitch);
    }
  });
  const follow = ({ keyboardPianoMode }) => {
    if (!keyboardPianoMode) {
      ShortcutManager.unregisterContext('TYPING_KEYBOARD');
      typing.releaseAll();
      return;
    }
    ShortcutManager.registerContext('TYPING_KEYBOARD', SHORTCUT_PRIORITY.MUSICAL_TYPING, {
      onKeyDown: (e) => window.location.pathname.startsWith('/daw') && typing.keyDown(e),
      onKeyUp: (e) => typing.keyUp(e),
      holds: (code) => typing.held.has(code)
    });
  };
  follow(usePlaybackStore.getState());
  usePlaybackStore.subscribe((state, before) => {
    if (state.keyboardPianoMode !== before.keyboardPianoMode) follow(state);
  });
  window.addEventListener('blur', () => typing.releaseAll());
};

const connect = () => {
  if (live) return;
  followTouchedInstrument();
  const manager = getMIDIDeviceManager();
  live = new MidiLiveInput({
    manager,
    getTarget,
    noteOn: (id, pitch, velocity, params) => engine()?.auditionNoteOn(id, pitch, velocity, params),
    noteOff: (id, pitch) => engine()?.auditionNoteOff(id, pitch),
    express: (id, values) => engine()?.instruments.get(id)?.setExpression?.(values)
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
