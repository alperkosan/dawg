/**
 * Listening to sounds in the library, the way FL Studio's browser does it: every press starts
 * the sound at its beginning, one sound at a time, only the first seconds unless all of it is
 * asked for. It plays the decoded samples in the studio's own audio context, as a channel would.
 */
import { create } from 'zustand';
import { fetchSound } from '@/lib/audio/fetchSound';
import { speakers } from '@/lib/audio/speakers';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { idleDetector } from '@/lib/utils/IdleDetector.js';

export const PREVIEW_SECONDS = 5;
const FADE_OUT_S = 0.3; // at the end of a sound that is cut
const LET_GO_S = 0.006; // time constant when a sound is stopped: short, but without a click
const MAX_DECODED_FILE = 12 * 1024 * 1024; // larger files are streamed
const MAX_CACHE = 160 * 1024 * 1024; // of decoded sound
const WAVE_POINTS = 160;

const VOLUME_KEY = 'dawg-sound-preview-volume';
const savedVolume = () => {
  try {
    const value = Number(localStorage.getItem(VOLUME_KEY) ?? 100);
    return value > 0 && value <= 100 ? value : 100; // silence is not remembered: the next visit would seem broken
  } catch {
    return 100;
  }
};
/** Squared like the listening volume, so that half way sounds about half as loud */
const gainOf = (percent) => (percent / 100) ** 2;

let ownContext = null;
function audioContext() {
  const studio = AudioEngineGlobal.get()?.audioContext;
  return studio && studio.state !== 'closed' ? studio : (ownContext ||= new AudioContext());
}

/** Loudest point of each slice, 0-1 */
export function waveOf(buffer, points = WAVE_POINTS) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const slice = buffer.length / points;
  return Array.from({ length: points }, (_, point) => {
    let peak = 0;
    const end = Math.min(buffer.length, Math.ceil((point + 1) * slice));
    for (const data of channels) {
      for (let i = Math.floor(point * slice); i < end; i++) peak = Math.max(peak, Math.abs(data[i]));
    }
    return Math.min(1, peak);
  });
}

// url -> promise of { buffer, wave, duration }, or of { stream: true } for a large file. Oldest use first.
const cache = new Map();
const sizes = new Map();

function makeRoom() {
  let total = [...sizes.values()].reduce((sum, size) => sum + size, 0);
  for (const url of [...cache.keys()].slice(0, -1)) {
    if (total <= MAX_CACHE) return;
    total -= sizes.get(url) ?? 0;
    sizes.delete(url);
    cache.delete(url);
  }
}

async function open(url) {
  const abort = new AbortController();
  const response = await fetchSound(url, { signal: abort.signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (Number(response.headers.get('content-length')) > MAX_DECODED_FILE) {
    abort.abort();
    return { stream: true };
  }
  const buffer = await audioContext().decodeAudioData(await response.arrayBuffer());
  if (cache.has(url)) sizes.set(url, buffer.length * buffer.numberOfChannels * 4);
  makeRoom();
  return { buffer, wave: waveOf(buffer), duration: buffer.duration };
}

function load(url) {
  const sound = cache.get(url) ?? open(url);
  cache.delete(url);
  cache.set(url, sound); // now the latest one used
  sound.catch(() => { if (cache.get(url) === sound) cache.delete(url); }); // the next press tries again
  return sound;
}

/** The gain a sound plays through; closes softly. */
function voice(context, level) {
  const gain = context.createGain();
  gain.gain.value = 1;
  gain.connect(level);
  return {
    gain,
    fadeAt(start, seconds) {
      gain.gain.setValueAtTime(1, start + seconds - FADE_OUT_S);
      gain.gain.linearRampToValueAtTime(0, start + seconds);
    },
    close() {
      const now = context.currentTime;
      const { value } = gain.gain;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(value, now);
      gain.gain.setTargetAtTime(0, now, LET_GO_S);
      setTimeout(() => gain.disconnect(), 100);
    },
  };
}

function playBuffer(context, level, buffer, seconds, onEnd) {
  const out = voice(context, level);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(out.gain);
  source.onended = () => {
    out.gain.disconnect();
    onEnd();
  };
  const start = context.currentTime;
  source.start(start);
  if (seconds < buffer.duration) {
    out.fadeAt(start, seconds);
    source.stop(start + seconds);
  }
  return () => {
    source.onended = null;
    out.close();
    source.stop(context.currentTime + 0.05);
  };
}

/**
 * For a file too large to decode whole. It can be stopped from the moment it is made, long
 * before it is heard: a new press must not leave it loading, then sounding.
 */
function streamed(context, level, url, whole, onEnd) {
  const out = voice(context, level);
  const audio = new Audio();
  const abort = new AbortController();
  let objectUrl = null;
  let timer = null;
  let playing = false;
  const halt = () => {
    clearTimeout(timer);
    audio.onended = null;
    audio.pause();
    audio.removeAttribute('src');
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  };
  const finish = () => {
    halt();
    out.gain.disconnect();
    onEnd();
  };

  const start = async () => {
    try {
      let src = url;
      // An <audio> element cannot send the sign-in: our own server's files are fetched first
      if (url.includes('/api/assets/')) {
        const response = await fetchSound(url, { signal: abort.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        if (abort.signal.aborted) return null;
        src = objectUrl = URL.createObjectURL(blob);
      }
      audio.crossOrigin = 'anonymous';
      audio.src = src;
      context.createMediaElementSource(audio).connect(out.gain);
      audio.onended = finish;
      await audio.play();
    } catch (error) {
      halt();
      out.close();
      throw error;
    }
    playing = true;
    const { duration } = audio;
    const seconds = whole ? duration : Math.min(PREVIEW_SECONDS, duration);
    if (seconds < duration) {
      out.fadeAt(context.currentTime, seconds);
      timer = setTimeout(finish, seconds * 1000);
    }
    return { duration, seconds };
  };

  const stop = () => {
    abort.abort();
    out.close();
    clearTimeout(timer);
    if (playing) setTimeout(halt, 50); // after the fade
    else halt();
  };
  return { start, stop };
}

let press = 0; // the latest one; whatever an earlier press still loads stays silent
let silence = null; // stops the sound that plays
idleDetector.keepAwake(() => silence !== null); // the studio sleeps when nobody moves, but someone listens
const levels = new WeakMap(); // context -> gain at the preview volume
let level = null;

function levelOf(context, percent) {
  level = levels.get(context);
  if (!level) {
    level = context.createGain();
    level.connect(speakers(context));
    levels.set(context, level);
  }
  level.gain.value = gainOf(percent);
  return level;
}

const hush = () => {
  silence?.();
  silence = null;
};

export const useSoundPreviewStore = create((set, get) => ({
  url: null, // the sound that was pressed last, while it loads or plays
  status: null, // 'loading' | 'playing' | 'failed'
  run: 0, // another number for every start
  seconds: 0, // how much of it this run plays
  duration: 0,
  volume: savedVolume(), // percent, for every preview

  /** Always from the beginning, also when it plays already. */
  play: async (url, { whole = false } = {}) => {
    if (!url) return;
    const run = ++press;
    hush();
    set({ url, status: 'loading', run, seconds: 0, duration: 0 });
    const ended = () => {
      if (run !== press) return;
      silence = null;
      set({ url: null, status: null });
    };
    try {
      const context = audioContext();
      if (context.state === 'suspended') context.resume().catch(() => {}); // a browser only allows it within the press
      const sound = await load(url);
      if (run !== press) return;
      const out = levelOf(context, get().volume);
      let { duration } = sound;
      let seconds = whole ? duration : Math.min(PREVIEW_SECONDS, duration);
      if (sound.stream) {
        const stream = streamed(context, out, url, whole, ended);
        silence = stream.stop;
        const times = await stream.start();
        if (run !== press) return;
        ({ duration, seconds } = times);
      } else {
        silence = playBuffer(context, out, sound.buffer, seconds, ended);
      }
      set({ status: 'playing', seconds, duration });
    } catch (error) {
      if (run !== press) return;
      silence = null;
      console.warn('Sound preview failed:', url, error);
      set({ status: 'failed' });
    }
  },

  stop: () => {
    press++;
    hush();
    set({ url: null, status: null });
  },

  setVolume: (percent) => {
    const volume = Math.max(0, Math.min(100, percent));
    set({ volume });
    if (level) level.gain.setTargetAtTime(gainOf(volume), level.context.currentTime, 0.012);
    try {
      localStorage.setItem(VOLUME_KEY, String(volume));
    } catch { /* storage is full or forbidden: it holds until the page closes */ }
  },
}));

/** Gets a sound ready, so that a press is heard at once. @returns its wave, or null for a streamed file */
export const prepareSound = async (url) => (await load(url)).wave ?? null;
