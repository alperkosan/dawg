import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getOutputDevice,
  onOutputDevice,
  setOutputDevice,
  speakers,
  supportsOutputDevice,
} from '@/lib/audio/speakers';
import { parseOutputDevices, useAudioOutputStore } from '@/store/useAudioOutputStore';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { getMediaPlayer, resetMediaPlayer } from '@/lib/media/MediaPlayer';

const STORAGE_KEY = 'dawg-audio-output-device-v1';

function createMockContext({ state = 'running', sinkId = '', setSinkIdImpl } = {}) {
  const ctx = {
    state,
    sinkId,
    currentTime: 0,
    destination: {},
    createGain: () => ({
      gain: { value: 1, cancelScheduledValues: vi.fn(), setTargetAtTime: vi.fn() },
      connect: vi.fn(),
    }),
    setSinkId: vi.fn(async (id) => {
      if (setSinkIdImpl) return setSinkIdImpl(id);
      ctx.sinkId = id;
    }),
  };
  return ctx;
}

describe('audio output device routing (speakers.js)', () => {
  const origAudioCtxSetSinkId = globalThis.AudioContext?.prototype?.setSinkId;
  const origMediaSetSinkId = globalThis.HTMLMediaElement?.prototype?.setSinkId;

  beforeEach(async () => {
    if (globalThis.AudioContext?.prototype) {
      globalThis.AudioContext.prototype.setSinkId = vi.fn(async () => {});
    }
    await setOutputDevice('');
  });

  afterEach(async () => {
    await setOutputDevice('');
    if (globalThis.AudioContext?.prototype) {
      if (origAudioCtxSetSinkId === undefined) delete globalThis.AudioContext.prototype.setSinkId;
      else globalThis.AudioContext.prototype.setSinkId = origAudioCtxSetSinkId;
    }
    if (globalThis.HTMLMediaElement?.prototype) {
      if (origMediaSetSinkId === undefined) delete globalThis.HTMLMediaElement.prototype.setSinkId;
      else globalThis.HTMLMediaElement.prototype.setSinkId = origMediaSetSinkId;
    }
  });

  it('detects browser setSinkId support', () => {
    expect(supportsOutputDevice()).toBe(true);
    delete globalThis.AudioContext.prototype.setSinkId;
    if (globalThis.HTMLMediaElement?.prototype) {
      delete globalThis.HTMLMediaElement.prototype.setSinkId;
    }
    expect(supportsOutputDevice()).toBe(false);
  });

  it('routes active AudioContexts, skips closed ones, and applies sinkId to new contexts', async () => {
    const activeCtx = createMockContext();
    const closedCtx = createMockContext({ state: 'closed' });
    speakers(activeCtx);
    speakers(closedCtx);

    const seen = [];
    const unsub = onOutputDevice((id) => seen.push(id));

    await setOutputDevice('usb-dac-1');
    expect(activeCtx.setSinkId).toHaveBeenCalledWith('usb-dac-1');
    expect(closedCtx.setSinkId).not.toHaveBeenCalled();
    expect(getOutputDevice()).toBe('usb-dac-1');
    expect(seen).toEqual(['', 'usb-dac-1']);

    // Newly registered AudioContext automatically inherits the selected output device
    const lateCtx = createMockContext();
    speakers(lateCtx);
    await Promise.resolve();
    expect(lateCtx.setSinkId).toHaveBeenCalledWith('usb-dac-1');

    // 'default' normalizes to ''
    await setOutputDevice('default');
    expect(getOutputDevice()).toBe('');
    expect(activeCtx.setSinkId).toHaveBeenLastCalledWith('');
    expect(lateCtx.setSinkId).toHaveBeenLastCalledWith('');

    // Clean up mocks so subsequent tests don't see them
    activeCtx.state = 'closed';
    lateCtx.state = 'closed';
    unsub();
  });

  it('throws and keeps previous sinkId if every target AudioContext rejects setSinkId', async () => {
    const err = Object.assign(new Error('Device not found'), { name: 'NotFoundError' });
    const failingCtx = createMockContext({
      setSinkIdImpl: async (id) => {
        if (id === 'missing-id') throw err;
        failingCtx.sinkId = id;
      },
    });
    speakers(failingCtx);

    await setOutputDevice('good-id');
    await expect(setOutputDevice('missing-id')).rejects.toThrow('Device not found');
    expect(getOutputDevice()).toBe('good-id');

    failingCtx.state = 'closed';
  });

  it('routes MediaPlayer HTMLAudioElement to the active output device on init and updates', async () => {
    const sinkCalls = [];
    const OrigAudio = globalThis.Audio;
    globalThis.Audio = class FakeAudio {
      constructor() {
        this.volume = 1;
        this.muted = false;
        this.currentTime = 0;
        this.duration = 0;
        this.src = '';
      }
      addEventListener() {}
      removeEventListener() {}
      pause() {}
      setSinkId(id) {
        sinkCalls.push(id);
        return Promise.resolve();
      }
    };

    try {
      await setOutputDevice('usb-dac-media');
      resetMediaPlayer();
      getMediaPlayer();
      expect(sinkCalls).toContain('usb-dac-media');

      await setOutputDevice('bt-headphones');
      expect(sinkCalls[sinkCalls.length - 1]).toBe('bt-headphones');
    } finally {
      resetMediaPlayer();
      globalThis.Audio = OrigAudio;
    }
  });
});

describe('parseOutputDevices()', () => {
  it('filters audiooutputs, deduplicates ids, and strips default prefixes cleanly', () => {
    const result = parseOutputDevices([
      { kind: 'audioinput', deviceId: 'mic-1', label: 'USB Mic' },
      { kind: 'audiooutput', deviceId: 'default', label: 'Default - Built-in Speakers' },
      { kind: 'audiooutput', deviceId: 'hw-1', label: 'Built-in Speakers' },
      { kind: 'audiooutput', deviceId: 'hw-2', label: 'Focusrite Scarlett 2i2' },
      { kind: 'audiooutput', deviceId: 'hw-2', label: 'Focusrite Scarlett 2i2 (dup)' },
    ]);

    expect(result.hasLabels).toBe(true);
    expect(result.defaultLabel).toBe('Built-in Speakers');
    expect(result.devices).toEqual([
      { deviceId: 'hw-1', label: 'Built-in Speakers' },
      { deviceId: 'hw-2', label: 'Focusrite Scarlett 2i2' },
    ]);
  });

  it('strips Turkish Varsayılan prefix and avoids redundant bare Default label', () => {
    const tr = parseOutputDevices([
      { kind: 'audiooutput', deviceId: 'default', label: 'Varsayılan - HDMI Çıkışı' },
      { kind: 'audiooutput', deviceId: 'hdmi', label: 'HDMI Çıkışı' },
    ]);
    expect(tr.defaultLabel).toBe('HDMI Çıkışı');

    const bare = parseOutputDevices([
      { kind: 'audiooutput', deviceId: 'default', label: 'Default' },
    ]);
    expect(bare.hasLabels).toBe(true);
    expect(bare.defaultLabel).toBe('');
    expect(bare.devices).toEqual([]);
  });

  it('marks hasLabels false when browser hides device labels before permission', () => {
    const hidden = parseOutputDevices([
      { kind: 'audiooutput', deviceId: '', label: '' },
      { kind: 'audiooutput', deviceId: 'default', label: '' },
    ]);
    expect(hidden.hasLabels).toBe(false);
    expect(hidden.devices).toEqual([]);
  });
});

describe('useAudioOutputStore', () => {
  const origAudioCtxSetSinkId = globalThis.AudioContext?.prototype?.setSinkId;
  const origMediaDevices = navigator.mediaDevices;
  const origEngine = AudioEngineGlobal.get();
  let mockCtx;

  beforeEach(async () => {
    localStorage.removeItem(STORAGE_KEY);
    if (globalThis.AudioContext?.prototype) {
      globalThis.AudioContext.prototype.setSinkId = vi.fn(async () => {});
    }
    mockCtx = createMockContext();
    AudioEngineGlobal.set({ audioContext: mockCtx });
    await setOutputDevice('');
    useAudioOutputStore.setState({
      supported: true,
      status: 'idle',
      devices: [],
      defaultLabel: '',
      selectedId: '',
      busy: false,
      error: null,
    });
  });

  afterEach(async () => {
    mockCtx.state = 'closed';
    await setOutputDevice('');
    AudioEngineGlobal.set(origEngine);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: origMediaDevices,
    });
    if (globalThis.AudioContext?.prototype) {
      if (origAudioCtxSetSinkId === undefined) delete globalThis.AudioContext.prototype.setSinkId;
      else globalThis.AudioContext.prototype.setSinkId = origAudioCtxSetSinkId;
    }
    localStorage.removeItem(STORAGE_KEY);
  });

  it('enters needs-permission when labels are hidden and unlocks via getUserMedia stopping mic tracks', async () => {
    const stopTrack = vi.fn();
    let unlocked = false;

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        addEventListener: vi.fn(),
        enumerateDevices: vi.fn(async () =>
          unlocked
            ? [
                { kind: 'audiooutput', deviceId: 'default', label: 'Default - Speakers' },
                { kind: 'audiooutput', deviceId: 'spk-1', label: 'Speakers' },
                { kind: 'audiooutput', deviceId: 'hp-2', label: 'Studio Headphones' },
              ]
            : [{ kind: 'audiooutput', deviceId: '', label: '' }]
        ),
        getUserMedia: vi.fn(async () => {
          unlocked = true;
          return { getTracks: () => [{ stop: stopTrack }] };
        }),
      },
    });

    await useAudioOutputStore.getState().refresh();
    expect(useAudioOutputStore.getState().status).toBe('needs-permission');

    const devices = await useAudioOutputStore.getState().unlockAndRefresh();
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(useAudioOutputStore.getState().status).toBe('ready');
    expect(devices.map((d) => d.deviceId)).toEqual(['spk-1', 'hp-2']);
  });

  it('handles denied permission (blocked) and missing microphone (no-mic) cleanly', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        addEventListener: vi.fn(),
        enumerateDevices: vi.fn(async () => [{ kind: 'audiooutput', deviceId: '', label: '' }]),
        getUserMedia: vi.fn(async () => {
          throw Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
        }),
      },
    });

    await useAudioOutputStore.getState().unlockAndRefresh();
    expect(useAudioOutputStore.getState().status).toBe('blocked');

    // Silent refresh keeps 'blocked' instead of reverting to 'needs-permission'
    await useAudioOutputStore.getState().refresh({ silent: true });
    expect(useAudioOutputStore.getState().status).toBe('blocked');

    // Now simulate desktop PC without a microphone
    useAudioOutputStore.setState({ status: 'needs-permission' });
    navigator.mediaDevices.getUserMedia = vi.fn(async () => {
      throw Object.assign(new Error('Requested device not found'), { name: 'NotFoundError' });
    });

    await useAudioOutputStore.getState().unlockAndRefresh();
    expect(useAudioOutputStore.getState().status).toBe('no-mic');

    await useAudioOutputStore.getState().refresh({ silent: true });
    expect(useAudioOutputStore.getState().status).toBe('no-mic');
  });

  it('persists selected output device and falls back to default when unplugged', async () => {
    let pluggedIn = true;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        addEventListener: vi.fn(),
        enumerateDevices: vi.fn(async () =>
          pluggedIn
            ? [
                { kind: 'audiooutput', deviceId: 'spk-1', label: 'Speakers' },
                { kind: 'audiooutput', deviceId: 'dac-1', label: 'USB DAC' },
              ]
            : [{ kind: 'audiooutput', deviceId: 'spk-1', label: 'Speakers' }]
        ),
      },
    });

    await useAudioOutputStore.getState().refresh();
    const ok = await useAudioOutputStore.getState().selectDevice('dac-1');
    expect(ok).toBe(true);
    expect(mockCtx.setSinkId).toHaveBeenCalledWith('dac-1');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('dac-1');
    expect(useAudioOutputStore.getState().selectedId).toBe('dac-1');

    // Unplug DAC and refresh -> auto-fallback to system default
    pluggedIn = false;
    await useAudioOutputStore.getState().refresh({ silent: true });
    expect(useAudioOutputStore.getState().selectedId).toBe('');
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(mockCtx.setSinkId).toHaveBeenLastCalledWith('');
  });

  it('restores saved device on boot and clears stale saved device if rejected', async () => {
    localStorage.setItem(STORAGE_KEY, 'dac-saved');
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        addEventListener: vi.fn(),
        enumerateDevices: vi.fn(async () => [
          { kind: 'audiooutput', deviceId: 'dac-saved', label: 'Saved DAC' },
        ]),
      },
    });

    await useAudioOutputStore.getState().restore();
    expect(useAudioOutputStore.getState().selectedId).toBe('dac-saved');
    expect(mockCtx.setSinkId).toHaveBeenCalledWith('dac-saved');

    // Now test stale device rejected by AudioContext when labels are hidden
    localStorage.setItem(STORAGE_KEY, 'gone-device');
    mockCtx.setSinkId = vi.fn(async (id) => {
      if (id === 'gone-device') {
        throw Object.assign(new Error('Not found'), { name: 'NotFoundError' });
      }
      mockCtx.sinkId = id;
    });
    navigator.mediaDevices.enumerateDevices = vi.fn(async () => [
      { kind: 'audiooutput', deviceId: '', label: '' },
    ]);

    await useAudioOutputStore.getState().restore();
    expect(useAudioOutputStore.getState().selectedId).toBe('');
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});
