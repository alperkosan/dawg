/**
 * What somebody picked or dropped, as a flat list of sounds that remember their folder. A pack is a folder or a zip file.
 *
 * @typedef {{ name: string, size: number, path: string[], open: () => Promise<File>, refused?: string }} Item
 * @typedef {{ items: Item[], skipped: Object<string, number> }} Found skipped: what a pack has besides sounds, by ending
 */
import { listZip } from '@/lib/utils/zip';
import { hasSoundName, SOUND_ACCEPT } from './soundFile.js';

export const PACK_ACCEPT = `${SOUND_ACCEPT},.zip`;

/** What systems leave in folders without anybody having put it there; ._ files are half of every pack made on a Mac */
const isJunk = (name) => name.startsWith('.') || /^(thumbs\.db|desktop\.ini|__macosx)$/i.test(name);
const isZip = (name) => name.toLowerCase().endsWith('.zip');
const endingOf = (name) => /\.[^.\s]+$/.exec(name)?.[0].toLowerCase() ?? name;

const itemOf = (file, path = []) => ({ name: file.name, size: file.size, path, open: async () => file });
const unreadable = (name, refused, path = []) => ({ name, size: 0, path, refused, open: async () => { throw new Error(refused); } });

/** Of a pack only the sounds are taken. A file somebody picked by itself stays in the list, to be told why it cannot be used. */
function soundsOf(files) {
  const found = { items: [], skipped: {} };
  for (const item of files) {
    if ([...item.path, item.name].some(isJunk)) continue;
    if (hasSoundName(item.name)) found.items.push(item);
    else found.skipped[endingOf(item.name)] = (found.skipped[endingOf(item.name)] || 0) + 1;
  }
  return found;
}

async function fromZip(file) {
  let files;
  try {
    files = await listZip(file);
  } catch {
    return { items: [unreadable(file.name, 'zip')], skipped: {} };
  }
  const found = soundsOf(files.map(({ path, size, locked, open }) => ({
    name: path.at(-1), size, path: path.slice(0, -1), open, ...(locked && { refused: 'locked' }),
  })));
  // Like the system does it: everything goes into one folder, and one that is there already is enough
  const tops = new Set(found.items.map((item) => item.path[0]));
  if (tops.size > 1 || tops.has(undefined)) {
    const top = file.name.slice(0, -'.zip'.length).trim() || 'Zip';
    found.items.forEach((item) => { item.path = [top, ...item.path]; });
  }
  return found;
}

/** @param {AbortSignal} signal somebody may have dropped the whole disk */
async function filesIn(folder, path, signal) {
  const here = [...path, folder.name], reader = folder.createReader(), entries = [];
  for (;;) {
    signal?.throwIfAborted();
    const some = await new Promise((resolve, reject) => reader.readEntries(resolve, reject)); // at most 100 in Chrome
    if (!some.length) break;
    entries.push(...some);
  }
  const files = await Promise.all(entries.filter((e) => e.isFile && !isJunk(e.name)).map((entry) =>
    new Promise((resolve, reject) => entry.file(resolve, reject)).then((file) => itemOf(file, here), () => unreadable(entry.name, 'broken', here))));
  for (const entry of entries) if (entry.isDirectory && !isJunk(entry.name)) files.push(...await filesIn(entry, here, signal));
  return files;
}

const merge = (parts) => ({
  items: parts.flatMap((part) => part.items),
  skipped: parts.reduce((all, { skipped }) => {
    for (const [ending, n] of Object.entries(skipped)) all[ending] = (all[ending] || 0) + n;
    return all;
  }, {}),
});

/** Every file as it is, a zip too: a pack dropped on the rack would become a hundred channels. @returns {Found} */
export const asTheyAre = (files) => ({ items: Array.from(files, (file) => itemOf(file)), skipped: {} });

/** Files picked by themselves. @returns {Promise<Found>} */
export async function fromFiles(files) {
  return merge(await Promise.all(Array.from(files, (file) =>
    (isZip(file.name) ? fromZip(file) : { items: [itemOf(file)], skipped: {} }))));
}

/** A folder picked with the button of the browser. @returns {Promise<Found>} */
export const fromFolder = async (files) =>
  soundsOf(Array.from(files, (file) => itemOf(file, file.webkitRelativePath.split('/').slice(0, -1))));

/**
 * Files, folders and zip files dropped from the computer. To be called during the drop itself: the browser forgets
 * what it held as soon as the event is over.
 * @returns {(signal?: AbortSignal) => Promise<Found>} reads it
 */
export function fromDrop(transfer) {
  const folders = [], files = [];
  for (const item of Array.from(transfer.items ?? [])) {
    if (item.kind !== 'file') continue;
    const entry = item.webkitGetAsEntry?.();
    if (entry?.isDirectory) folders.push(entry);
    else files.push(item.getAsFile());
  }
  if (!folders.length && !files.length) files.push(...transfer.files);
  return async (signal) => merge([
    await fromFiles(files.filter(Boolean)),
    ...await Promise.all(folders.map(async (folder) => soundsOf(await filesIn(folder, [], signal)))),
  ]);
}
