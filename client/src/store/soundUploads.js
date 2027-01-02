/**
 * Uploads into the library, as the part of useFileBrowserStore that does it. Whatever is picked or dropped at once is
 * one upload: one progress, one answer at the end. Each has a place in `uploads` while there is something to see:
 *
 * { id, stage: 'reading' | 'room' | 'sending' | 'failed', total, done, bytes, sent,
 *   needed, free, fitting,              in 'room': it does not fit, and this is how many sounds would
 *   uploaded, failed: [{ name, why }], skipped, canRetry }   in 'failed', until somebody closes it
 */
import { apiClient, failureReason } from '@/services/api.js';
import { asTheyAre } from '@/lib/audio/soundSources.js';
import { fingerprint, refusal, refusalAtSight } from '@/lib/audio/soundFile.js';
import { uploadFile, UploadType } from '@/lib/services/uploadService.js';
import { throughDrops, throughLimit } from '@/lib/utils/throughDrops';
import { formatBytes } from '@/lib/utils/formatBytes';
import { useAuthStore } from '@/store/useAuthStore.js';
import { translate, useLocaleStore } from '@/store/useLocaleStore';

const AT_ONCE = 4; // over all uploads
const PATHS_AT_ONCE = 500; // as the server takes them
const PAINT_MS = 150;
const HOPELESS = 6; // failures in a row that are not about the file: the others would only fail too, one by one

const REFUSALS = ['NAME_TAKEN', 'INTO_ITSELF', 'FOLDER_GONE', 'NOT_FOUND'];
/** Why something with the library went wrong, in the language of the user. Takes an error, or a part of an answer with a code. */
export const whyNot = (error) => (REFUSALS.includes(error?.code) ? translate(`browser.why.${error.code}`) : failureReason(error));

export const sameName = (name) => name.normalize('NFC').toLowerCase();
const sum = (items) => items.reduce((total, item) => total + item.size, 0);

/** "12 .aif, 3 .txt" */
export const skippedText = (skipped) => Object.entries(skipped).sort((a, b) => b[1] - a[1]).map(([ending, n]) => `${n} ${ending}`).join(', ');

/** As many sounds as there is room for: the small ones first, sent in the order they came */
function fitting(items, room) {
  const chosen = new Set();
  let left = room;
  for (const item of [...items].sort((a, b) => a.size - b.size)) {
    if (item.size > left) break;
    left -= item.size;
    chosen.add(item);
  }
  return items.filter((item) => chosen.has(item));
}

let free = AT_ONCE;
const waiting = [];
async function inTurn(run) {
  if (free > 0) free--;
  else await new Promise((go) => waiting.push(go));
  try {
    return await run();
  } finally {
    if (waiting.length) waiting.shift()();
    else free++;
  }
}

/** The folder that `path` leads to, if all of it is there already */
function folderAt(assets, parentId, path) {
  let here = parentId ?? null;
  for (const name of path) {
    const next = assets.find((a) => a.mime_type === 'folder' && (a.parent_folder_id ?? null) === here && sameName(a.filename) === sameName(name));
    if (!next) return undefined;
    here = next.id;
  }
  return here;
}

/** The sounds that were sent before, for a pack that broke off half way: item -> id */
async function alreadyThere(items, assets, parentId) {
  const known = new Map();
  for (const a of assets) if (a.metadata?.sha256) known.set(`${a.parent_folder_id ?? ''}/${sameName(a.filename)}/${a.file_size}`, a);
  const there = new Map(), folders = new Map();
  if (!known.size) return there;
  for (const item of items) {
    const key = item.path.join('/');
    if (!folders.has(key)) folders.set(key, folderAt(assets, parentId, item.path));
    const folder = folders.get(key);
    const twin = folder !== undefined && known.get(`${folder ?? ''}/${sameName(item.name)}/${item.size}`);
    if (twin && twin.metadata.sha256 === await item.open().then(fingerprint, () => undefined)) there.set(item, twin.id);
  }
  return there;
}

const beforeUnload = (e) => { e.preventDefault(); e.returnValue = ''; };

export const soundUploads = (set, get) => {
  const jobs = new Map(); // id -> { controller, decide, again }
  let running = 0;

  const change = (id, values) => set((state) => ({ uploads: state.uploads.map((u) => (u.id === id ? { ...u, ...values } : u)) }));
  const leave = (id) => {
    jobs.delete(id);
    set((state) => ({ uploads: state.uploads.filter((u) => u.id !== id) }));
  };
  /** The upload waits for an answer in the library, which may be closed: sounds are also dropped on the rack. */
  const callToLibrary = (text) => {
    if (get().isBrowserVisible) return;
    apiClient.showToast(text, 'warning', 10_000, { label: translate('browser.show'), onClick: () => get().setBrowserVisible(true) });
  };

  async function makeFolders(items, parentFolderId, signal) {
    const paths = [...new Map(items.map((item) => [JSON.stringify(item.path), item.path])).values()].filter((path) => path.length);
    const ids = new Map([['[]', parentFolderId]]);
    for (let i = 0; i < paths.length; i += PATHS_AT_ONCE) {
      const some = paths.slice(i, i + PATHS_AT_ONCE);
      const answer = await throughLimit(() => throughDrops(() => apiClient.ensureFolders(some, parentFolderId), signal), signal);
      some.forEach((path, n) => ids.set(JSON.stringify(path), answer.ids[n]));
    }
    return (item) => ids.get(JSON.stringify(item.path));
  }

  async function send(items, folderOf, { signal, onFail, onDone, paint }) {
    let noRoomFor = Infinity, inARow = 0, hopeless = null;
    const queue = [...items];
    const one = async (item) => {
      if (item.size >= noRoomFor) return onFail(item, 'room');
      if (hopeless) return onFail(item, 'failed', hopeless);
      try {
        const file = await item.open().catch(() => null);
        const refused = file ? await refusal(file) : 'broken';
        if (refused) return onFail(item, refused);
        const asset = await uploadFile(file, {
          type: UploadType.USER_ASSET,
          parentFolderId: folderOf(item),
          sha256: await fingerprint(file),
          signal,
          patient: true,
          onProgress: (percent) => paint(item, percent),
        });
        inARow = 0;
        return onDone(item, asset.id);
      } catch (error) {
        if (signal.aborted) return undefined;
        if (error.code === 'STORAGE_FULL') {
          noRoomFor = Math.min(noRoomFor, item.size);
          return onFail(item, 'room');
        }
        const why = whyNot(error);
        if (!error.status || error.status >= 500) inARow++;
        if (inARow >= HOPELESS || error.status === 401 || error.code === 'FOLDER_GONE') hopeless = why;
        return onFail(item, 'failed', why);
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      while (queue.length && !signal.aborted) await inTurn(async () => {
        if (queue.length && !signal.aborted) await one(queue.shift());
      });
    }));
  }

  /**
   * @param {(signal: AbortSignal) => Promise<import('@/lib/audio/soundSources.js').Found>} read
   * @returns the library nodes of the sounds that are there now
   */
  async function upload(read, parentFolderId) {
    const { isAuthenticated, isGuest } = useAuthStore.getState();
    if (!isAuthenticated || isGuest) {
      apiClient.showToast(translate('browser.signIn'), 'info', 5000);
      return [];
    }
    const size = (bytes) => formatBytes(bytes, useLocaleStore.getState().locale);
    const id = crypto.randomUUID(), controller = new AbortController(), { signal } = controller;
    jobs.set(id, { controller });
    set((state) => ({ uploads: [...state.uploads, { id, stage: 'reading', total: 0, done: 0, bytes: 0, sent: 0, failed: [] }] }));

    const stored = new Map(); // item -> id
    const failed = [];
    const onFail = (item, reason, why = translate(`browser.refused.${reason}`)) =>
      failed.push({ item, name: item.name, why, again: reason === 'room' || reason === 'failed' });
    let items = [], skipped = {}, already = 0, uploaded = 0, timer;
    try {
      ({ items, skipped } = await read(signal));
      // All that can be known beforehand comes before the first byte is sent
      const [assets, quota] = await Promise.all([get().userAssetsLoaded ? get().userAssets : get().loadUserAssets(), get().loadStorageQuota()]);
      signal.throwIfAborted();
      let usable = items.filter((item) => {
        const reason = item.refused || refusalAtSight(item);
        if (reason) onFail(item, reason);
        return !reason;
      });
      for (const [item, asset] of await alreadyThere(usable, assets, parentFolderId)) stored.set(item, asset);
      already = stored.size;
      usable = usable.filter((item) => !stored.has(item));

      const room = quota ? Math.max(0, quota.quota_bytes - quota.used_bytes) : Infinity;
      if (sum(usable) > room) {
        const some = fitting(usable, room);
        const values = { needed: sum(usable), free: room, fitting: some.length };
        change(id, { stage: 'room', ...values });
        callToLibrary(translate('browser.noRoom', { needed: size(values.needed), free: size(room) }));
        await new Promise((resolve, reject) => {
          jobs.get(id).decide = resolve;
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
        usable.forEach((item) => { if (!some.includes(item)) onFail(item, 'room'); });
        usable = some;
      }

      if (usable.length) {
        const parts = new Map(); // item -> bytes sent
        const before = failed.length;
        const show = () => {
          timer = null;
          change(id, { done: uploaded + failed.length - before, sent: [...parts.values()].reduce((a, b) => a + b, 0) });
        };
        const soon = () => { timer ??= setTimeout(show, PAINT_MS); };
        change(id, { stage: 'sending', total: usable.length, bytes: sum(usable) });
        try {
          const folderOf = await makeFolders(usable, parentFolderId, signal);
          await send(usable, folderOf, {
            signal,
            onFail: (item, ...why) => { onFail(item, ...why); parts.set(item, item.size); soon(); },
            onDone: (item, asset) => { stored.set(item, asset); uploaded++; parts.set(item, item.size); soon(); },
            paint: (item, percent) => { parts.set(item, (item.size * percent) / 100); soon(); },
          });
        } catch (error) {
          if (!signal.aborted) usable.forEach((item) => onFail(item, 'failed', whyNot(error))); // no folders, no sounds
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        console.error('Upload failed:', error);
        apiClient.showToast(`${translate('browser.uploadFailed')}: ${whyNot(error)}`, 'error', 8000);
        leave(id);
        return [];
      }
    }
    clearTimeout(timer);
    if (stored.size) await Promise.all([uploaded && get().loadUserAssets(), uploaded && get().loadStorageQuota()]);

    if (signal.aborted) {
      leave(id);
      if (uploaded) apiClient.showToast(translate('browser.uploadStopped', { n: uploaded }), 'info', 5000);
      return [];
    }
    const nodes = items.filter((item) => stored.has(item)).map((item) => get().soundNode(stored.get(item), item.name));
    if (nodes.length) get().showUploaded(nodes.at(-1), items.findLast((item) => stored.has(item)).path.length);

    if (failed.length) {
      const again = failed.filter((f) => f.again).map((f) => f.item);
      jobs.set(id, { controller, again: again.length ? { items: again, parentFolderId } : null });
      change(id, { stage: 'failed', uploaded, failed: failed.map(({ name, why }) => ({ name, why })), skipped, canRetry: again.length > 0 });
      callToLibrary(failed.length === 1
        ? translate('browser.refused', { name: failed[0].name, reason: failed[0].why })
        : translate('browser.notUploaded', { n: failed.length }));
      return nodes;
    }
    leave(id);
    const more = [
      already && uploaded && translate('browser.alreadyThere', { n: already }),
      Object.keys(skipped).length && translate('browser.skipped', { list: skippedText(skipped) }),
    ].filter(Boolean);
    const say = (key, values, type = 'success') =>
      apiClient.showToast([translate(key, values), ...more].join('. '), type, more.length ? 7000 : 3000);
    if (uploaded) say(uploaded === 1 ? 'browser.uploadedOne' : 'browser.uploadedMany', { n: uploaded, name: nodes.at(-1).name });
    else say(already ? 'browser.allThere' : 'browser.noSounds', {}, 'info');
    return nodes;
  }

  async function watched(read, parentFolderId) {
    if (!running++) window.addEventListener('beforeunload', beforeUnload);
    try {
      return await upload(read, parentFolderId);
    } finally {
      if (!--running) window.removeEventListener('beforeunload', beforeUnload);
    }
  }

  return {
    uploads: [],

    /** Files that were picked by themselves, such as those dropped on the channel rack. */
    uploadFiles: (files, parentFolderId = null) => watched(async () => asTheyAre(files), parentFolderId),
    /** Packs too. @param read see lib/audio/soundSources.js */
    uploadSounds: (read, parentFolderId = null) => watched(read, parentFolderId),

    /** Goes on with the sounds there is room for. */
    uploadFitting: (id) => jobs.get(id)?.decide?.(),
    /** Ends an upload. What arrived stays, what was on its way is taken back. Also closes one that is over. */
    stopUpload: (id) => {
      const job = jobs.get(id);
      if (get().uploads.find((u) => u.id === id)?.stage === 'failed') leave(id);
      else {
        job?.controller.abort();
        change(id, { stage: 'stopping' });
      }
    },
    retryUpload: (id) => {
      const again = jobs.get(id)?.again;
      leave(id);
      return again ? watched(async () => ({ items: again.items, skipped: {} }), again.parentFolderId) : Promise.resolve([]);
    },
  };
};
