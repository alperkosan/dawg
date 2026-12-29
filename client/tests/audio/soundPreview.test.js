import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/store/useAuthStore.js', () => ({ useAuthStore: { getState: () => ({ accessToken: 'token' }) } }));
vi.mock('@/services/api.js', () => ({ apiClient: { baseURL: '/api' } }));

const MB = 1024 * 1024;

const param = () => {
  const calls = [];
  const note = (name) => (...args) => calls.push([name, ...args]);
  return {
    calls,
    value: 1,
    setValueAtTime: note('set'),
    linearRampToValueAtTime: note('ramp'),
    setTargetAtTime: note('target'),
    cancelScheduledValues: note('cancel'),
  };
};

function fakeContext() {
  const context = {
    state: 'running',
    currentTime: 10,
    destination: {},
    gains: [],
    sources: [],
    seconds: 8, // length of whatever is decoded next
    frames: null,
    resume: vi.fn(() => Promise.resolve()),
    createGain: () => {
      const node = { gain: param(), context, connect: vi.fn(), disconnect: vi.fn() };
      context.gains.push(node);
      return node;
    },
    createBufferSource: () => {
      const source = { connect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null };
      context.sources.push(source);
      return source;
    },
    createMediaElementSource: () => ({ connect: vi.fn() }),
    decodeAudioData: vi.fn(async () => ({
      duration: context.seconds,
      length: context.frames ?? 1600,
      numberOfChannels: 1,
      getChannelData: () => new Float32Array(1600),
    })),
  };
  return context;
}

const answer = (size = 1000, ok = true) => ({
  ok,
  status: ok ? 200 : 500,
  headers: { get: () => String(size) },
  arrayBuffer: async () => new ArrayBuffer(8),
  blob: async () => new Blob(['x']),
});

const elements = [];
class FakeAudio {
  constructor() {
    this.duration = 60;
    this.pause = vi.fn(() => this.reject?.(new Error('AbortError')));
    this.play = vi.fn(() => new Promise((resolve, reject) => { this.resolve = resolve; this.reject = reject; }));
    this.removeAttribute = vi.fn();
    elements.push(this);
  }
}

let context;
let store;
const press = (url, options) => store.getState().play(url, options);
const sounding = () => context.sources.filter((source) => source.start.mock.calls.length && !source.stop.mock.calls.some(([at]) => at < context.currentTime + 1));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  elements.length = 0;
  context = fakeContext();
  const { AudioEngineGlobal } = await import('@/lib/core/AudioEngineGlobal');
  AudioEngineGlobal.set({ audioContext: context });
  vi.stubGlobal('fetch', vi.fn(async () => answer()));
  vi.stubGlobal('Audio', FakeAudio);
  URL.createObjectURL = vi.fn(() => 'blob:mine');
  URL.revokeObjectURL = vi.fn();
  store = (await import('@/store/useSoundPreviewStore')).useSoundPreviewStore;
});

afterEach(() => {
  store.getState().stop();
  vi.unstubAllGlobals();
});

describe('listening to a sound of the library', () => {
  it('starts it from the beginning on every press, one at a time', async () => {
    await press('a.wav');
    await press('a.wav');
    await press('a.wav');
    expect(context.sources).toHaveLength(3);
    context.sources.forEach((source) => expect(source.start.mock.calls).toEqual([[10]]));
    expect(sounding()).toEqual([context.sources[2]]);
    expect(context.decodeAudioData).toHaveBeenCalledTimes(1);
  });

  it('plays the first five seconds with a fade, all of it when asked, a short one fully', async () => {
    await press('a.wav');
    expect(context.sources[0].stop.mock.calls).toEqual([[15]]);
    const faded = context.gains.flatMap((gain) => gain.gain.calls);
    expect(faded).toContainEqual(['ramp', 0, 15]);

    await press('a.wav', { whole: true });
    expect(context.sources[1].stop).not.toHaveBeenCalled();
    expect(store.getState().seconds).toBe(8);

    context.seconds = 2;
    await press('short.wav');
    expect(context.sources[2].stop).not.toHaveBeenCalled();
  });

  it('keeps the studio from falling asleep while it is heard', async () => {
    const { idleDetector } = await import('@/lib/utils/IdleDetector.js');
    const awake = () => [...idleDetector.keepAwakeChecks].some((check) => check());
    await press('a.wav', { whole: true });
    expect(awake()).toBe(true);
    context.sources[0].onended();
    expect(awake()).toBe(false);
  });

  it('never plays a sound that finished loading after a later press or a stop', async () => {
    let late;
    fetch.mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }));
    const slow = press('slow.wav');
    await press('quick.wav');
    late(answer());
    await slow;
    expect(context.sources).toHaveLength(1);
    expect(store.getState().url).toBe('quick.wav');

    fetch.mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }));
    const stopped = press('other.wav');
    store.getState().stop();
    late(answer());
    await stopped;
    expect(context.sources).toHaveLength(1);
    expect(store.getState().status).toBeNull();
  });

  it('lets a sound go softly and takes its gain off when it ends by itself', async () => {
    await press('a.wav');
    const voice = context.sources[0].connect.mock.calls[0][0];
    context.sources[0].onended();
    expect(voice.disconnect).toHaveBeenCalled();
    expect(store.getState().url).toBeNull();

    await press('a.wav');
    const next = context.sources[1].connect.mock.calls[0][0];
    store.getState().stop();
    expect(next.gain.calls.map(([name]) => name)).toContain('target');
    expect(context.sources[1].stop).toHaveBeenLastCalledWith(10.05);
  });

  it('has one remembered volume that also changes what is playing', async () => {
    await press('a.wav');
    const level = context.sources[0].connect.mock.calls[0][0].connect.mock.calls[0][0];
    expect(level.gain.value).toBe(1);
    store.getState().setVolume(50);
    expect(level.gain.calls).toContainEqual(['target', 0.25, 10, 0.012]);
    expect(localStorage.getItem('dawg-sound-preview-volume')).toBe('50');
    await press('b.wav');
    expect(level.gain.value).toBe(0.25);
  });

  it('tries a failed load again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetch.mockImplementationOnce(async () => answer(10, false));
    await press('a.wav');
    expect(store.getState().status).toBe('failed');
    await press('a.wav');
    expect(store.getState().status).toBe('playing');
  });

  it('drops the oldest decoded sounds when they take too much room', async () => {
    context.frames = 15 * MB; // 60 MB of samples each
    for (const url of ['a.wav', 'b.wav', 'c.wav']) await press(url);
    await press('c.wav');
    await press('b.wav');
    expect(fetch).toHaveBeenCalledTimes(3);
    await press('a.wav');
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('stops with the transport, also before the studio has a transport', async () => {
    const { usePlaybackStore } = await import('@/store/usePlaybackStore');
    usePlaybackStore.setState({ _initController: async () => null });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await press('a.wav');
    await usePlaybackStore.getState().handleStop();
    expect(store.getState().status).toBeNull();
  }, 20000);
});

describe('a file too large to decode whole', () => {
  beforeEach(() => fetch.mockImplementation(async () => answer(20 * MB)));

  it('is silenced by the next press even before it was heard', async () => {
    const first = press('https://cdn/long.wav');
    await settle();
    const second = press('https://cdn/long.wav');
    expect(elements[0].pause).toHaveBeenCalled();
    await settle();
    elements[1].resolve();
    await Promise.all([first, second]);
    expect(store.getState().status).toBe('playing');
    expect(store.getState().seconds).toBe(5);
    expect(elements[1].pause).not.toHaveBeenCalled();
  });

  it('of the member is fetched with the sign-in, which an <audio> element cannot send', async () => {
    const pressed = press('/api/assets/1/file');
    await vi.waitFor(() => expect(elements[0]?.resolve).toBeDefined());
    expect(fetch.mock.calls.at(-1)[1].headers.Authorization).toBe('Bearer token');
    expect(elements[0].src).toBe('blob:mine');
    elements[0].resolve();
    await pressed;
    store.getState().stop();
    await vi.waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mine'));
  });
});
