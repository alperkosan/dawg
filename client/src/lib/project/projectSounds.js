/**
 * A sound that lies in the project file itself, as a data: address, is sent again with every save and makes the project
 * larger than one request may be. Before a save such sounds become files of the user, and the project only names them.
 */
import { apiClient } from '../../services/api.js';
import { uploadFile } from '../services/uploadService.js';

const SMALL = 64 * 1024; // characters: not worth a file of its own
const TYPES = { 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/ogg': 'ogg', 'audio/flac': 'flac', 'audio/mp4': 'm4a', 'audio/aac': 'aac' };
const isInside = (url) => typeof url === 'string' && url.length > SMALL && url.startsWith('data:audio/');
const REST = 10 * 60_000; // ms without another try after the storage refused a sound: else every save sends megabytes for nothing
let refusedAt = -Infinity;
const kept = new Map(); // the sound -> its address, for the next saves of the same studio

function fileOf(url, name) {
  const comma = url.indexOf(','), head = url.slice(5, comma), type = head.split(';')[0], body = url.slice(comma + 1);
  const text = head.endsWith(';base64') ? atob(body) : decodeURIComponent(body), bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
  const ending = TYPES[type] || 'wav', title = (name || 'Ses').replace(/[\\/]/g, ' ').slice(0, 200);
  return new File([bytes], title.toLowerCase().endsWith(`.${ending}`) ? title : `${title}.${ending}`, { type });
}

async function store(url, name) {
  if (kept.has(url)) return kept.get(url);
  const asset = await uploadFile(fileOf(url, name));
  if (!asset?.id) throw new Error('The sound has no address');
  // Through the server, as every sound of the browser: listeners of the project may hear it too
  const address = `${apiClient.baseURL}/assets/${asset.id}/file`;
  kept.set(url, address);
  return address;
}

/** The same project with its sounds outside. One that cannot be stored stays where it is, so nothing is ever lost. */
export async function soundsOutside(project) {
  const move = async (item, name) => {
    if (!isInside(item?.url) || (!kept.has(item.url) && Date.now() - refusedAt < REST)) return item;
    try {
      return { ...item, url: await store(item.url, item.name || name) };
    } catch (error) {
      refusedAt = Date.now();
      console.warn('A sound stays in the project file:', error);
      return item;
    }
  };
  // One after another: the same sound in two places is stored once
  const all = async (list, name) => { const out = []; for (const item of list) out.push(await move(item, name)); return out; };
  const { audio_assets: assets, instruments } = project;
  const result = { ...project };
  if (assets?.some((asset) => isInside(asset?.url))) result.audio_assets = await all(assets);
  if (instruments?.some((i) => isInside(i?.url) || i?.multiSamples?.some?.((s) => isInside(s?.url)))) {
    result.instruments = await all(instruments);
    for (const [i, instrument] of result.instruments.entries()) {
      if (instrument.multiSamples?.some?.((s) => isInside(s?.url))) result.instruments[i] = { ...instrument, multiSamples: await all(instrument.multiSamples, instrument.name) };
    }
  }
  return result;
}

export const forgetSounds = () => { kept.clear(); refusedAt = -Infinity; };
