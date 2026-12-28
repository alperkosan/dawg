/**
 * Shared loader & cache for Scratcher's real recorded human-vocal vinyl platters
 * (CC BY 4.0 VocalSet 1.2 + CC0 Virtuosity Drums).
 *
 * Preloaded by ensureEffectWorkletsLoaded() so both live playback and
 * OfflineAudioContext renders receive real PCM synchronously at node creation.
 */
const PLATTER_URLS = {
  1: '/audio/samples/effects/scratcher/fresh.flac',
  2: '/audio/samples/effects/scratcher/chirp.flac',
  3: '/audio/samples/effects/scratcher/ahh.flac',
};

let cachedPlatters = null;
let pendingLoad = null;

export function getCachedScratcherPlatters() {
  return cachedPlatters;
}

export async function ensureScratcherPlatters(audioContext) {
  if (cachedPlatters) return cachedPlatters;
  if (pendingLoad) return pendingLoad;

  pendingLoad = (async () => {
    const out = {};
    const decodeCtx = audioContext?.decodeAudioData
      ? audioContext
      : (typeof OfflineAudioContext !== 'undefined' ? new OfflineAudioContext(1, 1, 44100) : null);

    await Promise.all(
      Object.entries(PLATTER_URLS).map(async ([slot, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          if (!decodeCtx) return;
          const buf = await decodeCtx.decodeAudioData(arr.slice(0));
          const ch0 = buf.getChannelData(0);
          // Mix down to mono Float32Array if stereo
          if (buf.numberOfChannels > 1) {
            const ch1 = buf.getChannelData(1);
            const mono = new Float32Array(ch0.length);
            for (let i = 0; i < ch0.length; i++) mono[i] = 0.5 * (ch0[i] + ch1[i]);
            out[slot] = mono;
          } else {
            out[slot] = new Float32Array(ch0);
          }
        } catch (err) {
          console.warn(`[Scratcher] Platter ${url} load failed, using fallback:`, err);
        }
      })
    );

    if (Object.keys(out).length > 0) {
      cachedPlatters = out;
    }
    return cachedPlatters;
  })();

  try {
    return await pendingLoad;
  } finally {
    pendingLoad = null;
  }
}
