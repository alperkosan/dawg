/**
 * The sound of a clip made in the studio (a rendered pattern, a recording) lies only in this browser. Elsewhere a
 * rendered one was made again from the pattern, which may have changed since, and a recording was silent.
 *
 * After a save these sounds become files of the user. The save itself does not wait: a long stem takes a while to send.
 */
import { apiClient } from '@/services/api.js';
import { uploadFile } from '@/lib/services/uploadService.js';
import { audioAssetManager } from '@/lib/audio/AudioAssetManager';
import { soundIdsOf } from '@/lib/audio/clipParts';
import { localAudioCache } from '@/lib/audio/LocalAudioCache';
import { lossless, wavBlob } from '@/lib/audio/wavWriter';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useProjectAudioStore } from '@/store/useProjectAudioStore';
import { audioCacheKey, audioSource } from './projectAudioSource.js';
import { workspaceSignal } from './workspaceLifetime';

const ENDINGS = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/mpeg': 'mp3' };
// The browser keeps a rendered sound right after making it. A later copy was made again on opening the project
const MADE_AGAIN_MS = 5 * 60 * 1000;

const stored = new Map(); // sound -> its address, should its project be closed before it could be told
const refused = new Set();
let sending = 0;
let queue = Promise.resolve();

const idOf = (sample) => sample.assetId || sample.id;

/** The sounds the song plays that have no address yet */
function withoutAddress() {
  const played = new Set(useArrangementStore.getState().arrangementClips.filter((c) => c.type === 'audio').flatMap(soundIdsOf));
  return useProjectAudioStore.getState().samples.filter((s) => !audioSource(s) && (played.has(idOf(s)) || s.type === 'recording'));
}

/** The sound as it was made, or null when this browser only has one made again from a pattern of today */
async function original(sample) {
  const id = idOf(sample);
  const cached = await localAudioCache.loadAudioAsset(id);
  if (cached) {
    const again = cached.metadata.rehydrated
      || (sample.type !== 'recording' && cached.updatedAt - sample.createdAt > MADE_AGAIN_MS);
    if (again) return null;
    return new Blob([cached.arrayBuffer], { type: (sample.metadata?.mimeType || 'audio/wav').split(';')[0] });
  }
  const asset = audioAssetManager.getAsset(id);
  if (!asset?.buffer || asset.metadata?.rehydratedAt || asset.metadata?.rehydrated) return null;
  return wavBlob(asset.buffer, lossless(asset.buffer));
}

async function store(sample) {
  const id = idOf(sample);
  if (stored.has(id)) return stored.get(id);
  const sound = await original(sample);
  if (!sound) return null;
  const title = (sample.name || 'Audio').replace(/[\\/]/g, ' ').slice(0, 200);
  const file = await uploadFile(new File([sound], `${title}.${ENDINGS[sound.type] || 'wav'}`, { type: sound.type }));
  if (!file?.id) throw new Error('The sound has no address');
  const address = `${apiClient.baseURL}/assets/${file.id}/file`;
  stored.set(id, address);
  // The next opening here asks for the address: it need not be downloaded
  const key = await audioCacheKey(id, address);
  if (key) await localAudioCache.saveAudioAsset(key, sound, { name: sample.name });
  return address;
}

/** The browser asks before the page is closed while a sound is on its way */
export const soundsUnderWay = () => sending > 0;

/**
 * @param {boolean} [options.again] Also try those that could not be stored before
 * @returns {Promise<{ told: number, failed: string[] }>} how many sounds of the project got an address, and the names of those that could not
 */
export function storeClipSounds({ again = false } = {}) {
  const signal = workspaceSignal();
  const run = async () => {
    const result = { told: 0, failed: [] };
    if (signal.aborted) return result;
    if (again) refused.clear();
    for (const sample of withoutAddress()) {
      const id = idOf(sample);
      if (refused.has(id)) continue;
      let address = null;
      sending++;
      try {
        address = await store(sample);
      } catch (error) {
        console.warn('The sound of a clip could not be stored:', error);
        refused.add(id);
        result.failed.push(sample.name);
      } finally {
        sending--;
      }
      if (signal.aborted) return { told: 0, failed: [] };
      const now = address && useProjectAudioStore.getState().samples.find((s) => idOf(s) === id);
      if (!now) continue;
      const asset = audioAssetManager.assets.get(id);
      if (asset) asset.url = address;
      useProjectAudioStore.getState().addSample({ ...now, url: address });
      result.told++;
    }
    return result;
  };
  const done = queue.then(run);
  queue = done.catch(() => {});
  return done;
}

export const forgetClipSounds = () => { stored.clear(); refused.clear(); };
