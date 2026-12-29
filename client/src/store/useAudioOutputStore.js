import { create } from 'zustand';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { setOutputDevice, supportsOutputDevice } from '@/lib/audio/speakers';

const STORAGE_KEY = 'dawg-audio-output-device-v1';

let listeningDeviceChange = false;

const readSavedId = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return !raw || raw === 'default' ? '' : raw;
  } catch {
    return '';
  }
};

const writeSavedId = (id) => {
  try {
    if (!id) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, id);
  } catch { /* storage disabled or full */ }
};

const cleanDefaultPrefix = (label = '') => {
  const trimmed = label.trim();
  if (/^(default|varsayılan|system default|sistem varsayılanı)$/i.test(trimmed)) return '';
  return trimmed.replace(/^(Default|Varsayılan)\s*[-–—:]\s*/i, '').trim();
};

/**
 * Turn raw `enumerateDevices()` entries into a clean list of hardware audio outputs.
 * Extracts the OS default name (when Chrome provides a synthetic `default` entry) and
 * drops duplicates so the picker stays crisp.
 */
export function parseOutputDevices(rawDevices = []) {
  const outputs = rawDevices.filter((d) => d && d.kind === 'audiooutput');
  let defaultLabel = '';
  const seen = new Set();
  const devices = [];

  for (const d of outputs) {
    const id = d.deviceId || '';
    const label = (d.label || '').trim();
    if (id === 'default') {
      if (label) defaultLabel = cleanDefaultPrefix(label);
      continue;
    }
    if (!id || seen.has(id)) continue;
    seen.add(id);
    devices.push({ deviceId: id, label });
  }

  const hasLabels = outputs.some((d) => (d.label || '').trim().length > 0);
  return { devices: devices.filter((d) => d.label.length > 0), defaultLabel, hasLabels };
}

const studioContext = () => {
  const engine = AudioEngineGlobal.get() || (typeof window !== 'undefined' ? window.audioEngine : null);
  return engine?.audioContext || null;
};

/**
 * Audio output device store (AudioContext.setSinkId + MediaPlayer).
 * status: idle | ready | needs-permission | blocked | no-mic | unsupported | error
 */
export const useAudioOutputStore = create((set, get) => ({
  supported: supportsOutputDevice(),
  status: supportsOutputDevice() ? 'idle' : 'unsupported',
  devices: [],
  defaultLabel: '',
  selectedId: readSavedId(),
  busy: false,
  error: null,

  _watchDeviceChanges: () => {
    if (listeningDeviceChange) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.addEventListener) return;
    listeningDeviceChange = true;
    navigator.mediaDevices.addEventListener('devicechange', () => {
      void get().refresh({ silent: true });
    });
  },

  refresh: async ({ silent = false } = {}) => {
    if (!supportsOutputDevice()) {
      set({ supported: false, status: 'unsupported', devices: [], defaultLabel: '' });
      return [];
    }
    if (!navigator?.mediaDevices?.enumerateDevices) {
      set({ supported: false, status: 'unsupported', devices: [], defaultLabel: '' });
      return [];
    }

    get()._watchDeviceChanges();
    if (!silent) set({ busy: true, error: null });

    try {
      const raw = await navigator.mediaDevices.enumerateDevices();
      const { devices, defaultLabel, hasLabels } = parseOutputDevices(raw);
      const currentSelected = get().selectedId;

      if (!hasLabels) {
        const prev = get().status;
        set({
          supported: true,
          status: prev === 'blocked' || prev === 'no-mic' ? prev : 'needs-permission',
          devices: [],
          defaultLabel: '',
          busy: false,
        });
        return [];
      }

      // If the previously selected hardware output was unplugged, fall back cleanly to system default
      let nextSelected = currentSelected;
      if (currentSelected && !devices.some((d) => d.deviceId === currentSelected)) {
        nextSelected = '';
        writeSavedId('');
        await setOutputDevice('', studioContext()).catch(() => {});
      }

      set({
        supported: true,
        status: 'ready',
        devices,
        defaultLabel,
        selectedId: nextSelected,
        busy: false,
        error: null,
      });
      return devices;
    } catch (err) {
      set({ busy: false, status: 'error', error: err?.message || String(err) });
      return [];
    }
  },

  /**
   * Explicit user-triggered device discovery when the browser hides output labels before permission.
   * Uses native `selectAudioOutput()` when available, otherwise requests a brief audio permission
   * and immediately stops every microphone track.
   */
  unlockAndRefresh: async () => {
    if (!supportsOutputDevice() || !navigator?.mediaDevices) {
      set({ supported: false, status: 'unsupported' });
      return [];
    }

    set({ busy: true, error: null });

    // First check if labels are already visible (e.g. permission granted earlier)
    const existing = await get().refresh({ silent: true });
    if (existing.length > 0 || get().status === 'ready') {
      set({ busy: false });
      return existing;
    }

    // Prefer the microphone-free spec API when the browser exposes it
    if (typeof navigator.mediaDevices.selectAudioOutput === 'function') {
      try {
        const picked = await navigator.mediaDevices.selectAudioOutput();
        await get().refresh({ silent: true });
        if (picked?.deviceId) {
          await get().selectDevice(picked.deviceId);
        }
        set({ busy: false });
        return get().devices;
      } catch (err) {
        if (err?.name === 'NotAllowedError') {
          set({ busy: false, status: 'blocked', error: null });
          return [];
        }
        // Fall through to getUserMedia unlock if selectAudioOutput isn't usable here
      }
    }

    if (typeof navigator.mediaDevices.getUserMedia !== 'function') {
      set({ busy: false, status: 'unsupported' });
      return [];
    }

    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        set({ busy: false, status: 'blocked', error: null });
        return [];
      }
      if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
        set({ busy: false, status: 'no-mic', error: null });
        return [];
      }
      set({ busy: false, status: 'error', error: err?.message || String(err) });
      return [];
    } finally {
      stream?.getTracks().forEach((track) => track.stop());
    }

    return get().refresh({ silent: false });
  },

  selectDevice: async (deviceId) => {
    if (!supportsOutputDevice()) {
      set({ supported: false, status: 'unsupported' });
      return false;
    }
    const next = !deviceId || deviceId === 'default' ? '' : String(deviceId);
    set({ busy: true, error: null });
    try {
      await setOutputDevice(next, studioContext());
      writeSavedId(next);
      set({ selectedId: next, busy: false, error: null });
      return true;
    } catch (err) {
      // If device vanished between list & select, gracefully fall back to system default
      if (err?.name === 'NotFoundError' || err?.name === 'AbortError') {
        await setOutputDevice('', studioContext()).catch(() => {});
        writeSavedId('');
        set({ selectedId: '', busy: false, error: err?.message || String(err) });
        void get().refresh({ silent: true });
        return false;
      }
      set({ busy: false, error: err?.message || String(err) });
      return false;
    }
  },

  /** Called on app/studio boot: refreshes list silently and re-applies saved output if still plugged in. */
  restore: async () => {
    if (!supportsOutputDevice()) {
      set({ supported: false, status: 'unsupported' });
      return;
    }
    const saved = readSavedId();
    set({ selectedId: saved });
    const devices = await get().refresh({ silent: true });
    if (saved) {
      // If labels aren't exposed yet we can still attempt setSinkId with the persisted deviceId;
      // if Chrome rejects it (device gone or invalid), silently fall back to system default.
      const known = devices.length === 0 || devices.some((d) => d.deviceId === saved);
      if (known) {
        try {
          await setOutputDevice(saved, studioContext());
        } catch {
          writeSavedId('');
          set({ selectedId: '' });
          await setOutputDevice('', studioContext()).catch(() => {});
        }
      }
    }
  },
}));
