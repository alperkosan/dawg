/**
 * A sound made in the studio (a rendered pattern, a clip) as a Sampler channel of its own.
 *
 * Such a sound has no address. A channel that only knew its id was silent after the next opening, so the channel carries
 * the sound itself. The next save makes it a file of the user, see projectSounds.js.
 */
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { workspaceSignal } from '@/lib/project/workspaceLifetime';
import { audioAssetManager } from './AudioAssetManager';
import { localAudioCache } from './LocalAudioCache';
import { lossless, wavBlob } from './wavWriter';

const lasting = (url) => (url && !url.startsWith('blob:') && /^(https?:|data:|\/)/.test(url) ? url : null);

const asAddress = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

/** What a channel needs to play it. cutItself off: a loop played again lets the end of the round before ring out. */
async function sourceOf({ name, buffer, url = null, ...settings }) {
  const address = lasting(url) || await asAddress(wavBlob(buffer, lossless(buffer)));
  return { cutItself: false, ...settings, name, type: 'sample', url: address, audioBuffer: buffer };
}

/** A sound of the arrangement or of its list, for a channel. Null when it is not there (yet). */
export async function sourceFromAsset(assetId, { name, ...settings } = {}) {
  const asset = audioAssetManager.getAsset(assetId);
  return asset?.buffer ? sourceOf({ name: name || asset.name || 'Audio', buffer: asset.buffer, url: asset.url, ...settings }) : null;
}

/** @returns the new channel, or null when another project was opened meanwhile */
export async function channelFromSound(sound) {
  const signal = workspaceSignal();
  const source = await sourceOf(sound);
  if (signal.aborted) return null;
  const store = useInstrumentsStore.getState();
  const before = new Set(store.instruments.map((i) => i.id));
  store.handleAddNewInstrument(source);
  const added = useInstrumentsStore.getState().instruments.find((i) => !before.has(i.id));
  if (added) usePanelsStore.getState().handleEditInstrument(added);
  return added || null;
}

/** The same for a sound of the arrangement or of its list. Null when the sound is not there (yet). */
export async function channelFromAsset(assetId, { name, ...settings } = {}) {
  const asset = audioAssetManager.getAsset(assetId);
  if (!asset?.buffer) return null;
  return channelFromSound({ name: name || asset.name || 'Audio', buffer: asset.buffer, url: asset.url, ...settings });
}

/** Channels saved with only the id of their sound: this browser may still have it. */
export async function withTheirSounds(instruments) {
  return Promise.all(instruments.map(async (instrument) => {
    if (instrument?.type !== 'sample' || !instrument.assetId || instrument.url !== instrument.assetId) return instrument;
    const found = await localAudioCache.loadAudioAsset(instrument.assetId);
    if (!found?.arrayBuffer) return instrument;
    return { ...instrument, url: await asAddress(new Blob([found.arrayBuffer], { type: 'audio/wav' })) };
  }));
}
