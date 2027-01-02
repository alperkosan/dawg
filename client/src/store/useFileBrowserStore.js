// src/store/useFileBrowserStore.js - Dynamic audio manifest loading + Backend integration
import { create } from 'zustand';
import { isCompactStudio } from '@/hooks/useCompactStudio';
import { FILE_SYSTEM_TYPES } from '@/config/constants';
import { apiClient } from '@/services/api.js';
import { storageService } from '@/services/storage.js';
import { throughDrops, throughLimit } from '@/lib/utils/throughDrops';
import { sameName, soundUploads, whyNot } from '@/store/soundUploads.js';
import { translate, useLocaleStore } from '@/store/useLocaleStore';
import { useAuthStore } from '@/store/useAuthStore.js';

/**
 * ✅ FIX: Normalize asset URL to use API endpoint instead of MinIO/CDN
 * Converts MinIO/CDN URLs to API endpoint format
 * System assets and user assets use backend proxy endpoints to avoid CORS issues
 */
function normalizeAssetUrl(storageUrl, assetId, isSystemAsset = false, storageKey) {
  const cleanUrl = storageUrl
    ? storageUrl.replace(/[\n\r\t\s]+/g, '').trim()
    : '';

  const looksLikeSystemUrl = cleanUrl && (
    cleanUrl.includes('dawg.b-cdn.net/system-assets') ||
    cleanUrl.includes('system-assets/')
  );
  const isSystem = isSystemAsset || looksLikeSystemUrl;

  // ✅ FIX: Force API proxy for ALL assets (including system) to avoid CORS issues
  // The CDN might block direct browser access, so we route through our backend
  if (assetId) {
    // If it's a user asset OR a system asset causing CORS, proxy it.
    // We treat everything with an ID as a database asset that can be proxied.
    // For purely static manifest files without IDs, we might fallback to raw URLs, 
    // but here we are dealing with db-indexed assets.
    return `${apiClient.baseURL}/assets/${isSystem ? 'system/' : ''}${assetId}/file`;
  }

  // Prefer absolute CDN URLs when already provided
  if (cleanUrl && cleanUrl.startsWith('http')) {
    return cleanUrl;
  }

  const isApiPath = cleanUrl && cleanUrl.startsWith('/api/');
  const isApiUrl = cleanUrl && cleanUrl.includes('/api/assets/');

  // If we're still holding onto an API URL but have the storage key, construct CDN URL on the fly
  if ((!cleanUrl || isApiPath || isApiUrl) && storageKey) {
    const cdnUrl = storageService.getCDNUrl(storageKey, assetId);
    if (cdnUrl) {
      return cdnUrl;
    }
  }

  // If already an API endpoint, ensure it's absolute for the browser
  if (isApiPath) {
    return `${apiClient.baseURL}${cleanUrl}`;
  }
  if (isApiUrl) {
    return cleanUrl;
  }

  // Legacy local/minio links -> fall back to API proxy
  if (cleanUrl && (cleanUrl.includes('localhost:9000') || cleanUrl.includes('dawg-audio'))) {
    return `${apiClient.baseURL}/assets/${assetId}/file`;
  }

  // If we still have a relative path for system asset, send via proxy
  if (isSystem) {
    return `${apiClient.baseURL}/assets/system/${assetId}/file`;
  }

  if (cleanUrl) {
    return cleanUrl.startsWith('http')
      ? cleanUrl
      : cleanUrl.startsWith('//')
        ? `https:${cleanUrl}`
        : cleanUrl;
  }

  // Last resort fallback
  return `${apiClient.baseURL}/assets/${assetId}/file`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The member's own folder an upload goes into when this node is chosen; null means none. */
export const uploadTarget = (node) =>
  (node?.type === FILE_SYSTEM_TYPES.FOLDER && !node.readOnly && UUID.test(node.id) ? node.id : null);

export const closedFolders = (state) => state.closedInSearch ?? state.closed;

/** What the member may rename, move and delete: files of the server carry an assetId, folders have its id */
export const isOwn = (node) => Boolean(node && !node.readOnly && (node.assetId || uploadTarget(node)));

const MANY = 1000; // ids or sounds in one request, as the server takes them

export const findNode = (node, nodeId) => {
  if (node.id === nodeId) return node;
  for (const child of node.children || []) {
    const found = findNode(child, nodeId);
    if (found) return found;
  }
  return null;
};

/**
 * ✅ DYNAMIC: Load audio manifest
 * This function loads the manifest.json generated at build time
 */
async function loadAudioManifest() {
  try {
    return await throughDrops(async () => {
      const response = await fetch('/audio-manifest.json');
      if (!response.ok) {
        console.warn('⚠️ Audio manifest not found, using empty structure');
        return null;
      }
      return response.json();
    });
  } catch (error) {
    console.warn('⚠️ Failed to load audio manifest:', error);
    return null;
  }
}

/** By name, as every browser of files shows them: a pack arrives in no particular order */
function byName(nodes) {
  const { compare } = new Intl.Collator(useLocaleStore.getState().locale, { numeric: true, sensitivity: 'base' });
  const shown = (node) => (node.children ? node.name : node.name.replace(/\.[^.]+$/, '')); // "Hat" before "Hat 2"
  return nodes.sort((a, b) => Boolean(b.children) - Boolean(a.children) || compare(shown(a), shown(b)));
}

/** The member's folders with what is in them, and the sounds that are in none. */
function ownTree(assets) {
  const nodes = new Map(assets.map((asset) => [asset.id, asset.mime_type === 'folder'
    ? { id: asset.id, type: FILE_SYSTEM_TYPES.FOLDER, name: asset.filename, parentFolderId: asset.parent_folder_id ?? null, children: [] }
    : {
      id: asset.id,
      type: FILE_SYSTEM_TYPES.FILE,
      name: asset.filename,
      url: normalizeAssetUrl(asset.storage_url, asset.id, false, asset.storage_key),
      readOnly: false,
      assetId: asset.id,
      parentFolderId: asset.parent_folder_id ?? null
    }]));
  const outside = [];
  for (const node of nodes.values()) (nodes.get(node.parentFolderId)?.children ?? outside).push(node);
  for (const node of nodes.values()) if (node.children) byName(node.children);
  byName(outside);
  return {
    folders: outside.filter((node) => node.children),
    sounds: outside.filter((node) => !node.children)
  };
}

/**
 * ✅ DYNAMIC: Build file tree from manifest, user assets, and system assets
 */
function buildFileTreeFromManifest(manifest, userAssets = [], systemAssets = [], systemPacks = []) {
  const dawgLibraryChildren = [];

  // ✅ FIX: Add static assets from manifest (build-time)
  if (manifest && manifest.directories) {
    for (const dir of manifest.directories) {
      // Create folder for each directory in manifest
      const folderId = `folder-dawg-${dir.path.replace(/\//g, '-')}`;
      // Use directory name, or format path nicely (e.g., "drums", "instruments/piano" -> "Piano")
      let folderName = dir.name;
      if (dir.path.includes('/')) {
        // For nested paths like "instruments/piano", use the last part
        folderName = dir.path.split('/').pop();
        // Capitalize first letter
        folderName = folderName.charAt(0).toUpperCase() + folderName.slice(1);
      } else {
        // Capitalize first letter for single-level directories
        folderName = folderName.charAt(0).toUpperCase() + folderName.slice(1);
      }

      const folderChildren = dir.files.map((file, index) => {
        const uniquePath = (file.url || `${dir.path}/${file.name}`)
          .replace(/[^a-zA-Z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .toLowerCase();
        return {
          id: `file-${uniquePath || `${folderId}-${index}`}`,
          type: FILE_SYSTEM_TYPES.FILE,
          name: file.name,
          url: file.url,
          readOnly: true
        };
      });

      dawgLibraryChildren.push({
        id: folderId,
        name: folderName,
        type: FILE_SYSTEM_TYPES.FOLDER,
        children: folderChildren
      });
    }
  }

  // ✅ NEW: Add dynamic system assets from database
  // Use systemPacks to organize assets by pack
  if (systemPacks && systemPacks.length > 0) {
    // Create a map of packId -> pack for quick lookup
    const packMap = new Map();
    systemPacks.forEach(pack => {
      packMap.set(pack.id, pack);
    });

    // Group system assets by pack
    const assetsByPack = {};
    const assetsWithoutPack = [];

    if (systemAssets && systemAssets.length > 0) {
      systemAssets.forEach(asset => {
        if (asset.packId && packMap.has(asset.packId)) {
          if (!assetsByPack[asset.packId]) {
            const pack = packMap.get(asset.packId);
            assetsByPack[asset.packId] = {
              packId: asset.packId,
              packName: pack.name || asset.packName,
              assets: []
            };
          }
          assetsByPack[asset.packId].assets.push(asset);
        } else {
          assetsWithoutPack.push(asset);
        }
      });
    }

    // Create folders for packs (in the order they appear in systemPacks)
    systemPacks.forEach(pack => {
      const packAssets = assetsByPack[pack.id]?.assets || [];
      // Only show packs that have assets or are explicitly marked to show
      if (packAssets.length > 0 || pack.isActive) {
        const packFolderId = `folder-pack-${pack.id}`;
        const packFolder = {
          id: packFolderId,
          name: pack.name,
          type: FILE_SYSTEM_TYPES.FOLDER,
          readOnly: true,
          children: packAssets.map(asset => ({
            id: asset.id,
            type: FILE_SYSTEM_TYPES.FILE,
            name: asset.name,
            url: normalizeAssetUrl(asset.storageUrl, asset.id, false, asset.storageKey),
            readOnly: true,
            assetId: asset.id,
            bpm: asset.bpm,
            keySignature: asset.keySignature,
            tags: asset.tags,
            isPremium: asset.isPremium
          }))
        };
        dawgLibraryChildren.push(packFolder);
      }
    });

    // Add assets without pack to a default folder
    if (assetsWithoutPack.length > 0) {
      const defaultFolder = {
        id: 'folder-system-default',
        name: 'System Assets',
        type: FILE_SYSTEM_TYPES.FOLDER,
        readOnly: true,
        children: assetsWithoutPack.map(asset => ({
          id: asset.id,
          type: FILE_SYSTEM_TYPES.FILE,
          name: asset.name,
          url: normalizeAssetUrl(asset.storageUrl, asset.id, false, asset.storageKey),
          readOnly: true,
          assetId: asset.id,
          bpm: asset.bpm,
          keySignature: asset.keySignature,
          tags: asset.tags,
          isPremium: asset.isPremium
        }))
      };
      dawgLibraryChildren.push(defaultFolder);
    }
  } else if (systemAssets && systemAssets.length > 0) {
    // Fallback: If no packs but we have assets, group by packId from assets
    const assetsByPack = {};
    const assetsWithoutPack = [];

    systemAssets.forEach(asset => {
      if (asset.packId && asset.packName) {
        if (!assetsByPack[asset.packId]) {
          assetsByPack[asset.packId] = {
            packId: asset.packId,
            packName: asset.packName,
            assets: []
          };
        }
        assetsByPack[asset.packId].assets.push(asset);
      } else {
        assetsWithoutPack.push(asset);
      }
    });

    // Create folders for packs
    Object.values(assetsByPack).forEach(packData => {
      const packFolderId = `folder-pack-${packData.packId}`;
      const packFolder = {
        id: packFolderId,
        name: packData.packName,
        type: FILE_SYSTEM_TYPES.FOLDER,
        readOnly: true,
        children: packData.assets.map(asset => ({
          id: asset.id,
          type: FILE_SYSTEM_TYPES.FILE,
          name: asset.name,
          url: normalizeAssetUrl(asset.storageUrl, asset.id, false, asset.storageKey),
          readOnly: true,
          assetId: asset.id,
          bpm: asset.bpm,
          keySignature: asset.keySignature,
          tags: asset.tags,
          isPremium: asset.isPremium
        }))
      };
      dawgLibraryChildren.push(packFolder);
    });

    // Add assets without pack to a default folder
    if (assetsWithoutPack.length > 0) {
      const defaultFolder = {
        id: 'folder-system-default',
        name: 'System Assets',
        type: FILE_SYSTEM_TYPES.FOLDER,
        readOnly: true,
        children: assetsWithoutPack.map(asset => ({
          id: asset.id,
          type: FILE_SYSTEM_TYPES.FILE,
          name: asset.name,
          url: normalizeAssetUrl(asset.storageUrl, asset.id, false, asset.storageKey),
          readOnly: true,
          assetId: asset.id,
          bpm: asset.bpm,
          keySignature: asset.keySignature,
          tags: asset.tags,
          isPremium: asset.isPremium
        }))
      };
      dawgLibraryChildren.push(defaultFolder);
    }
  }

  // The member's own sounds first: below the factory library nobody found them
  const { folders, sounds } = ownTree(userAssets);
  const rootChildren = [...folders];
  if (sounds.length > 0) {
    rootChildren.push({
      id: 'folder-user-samples',
      name: 'My Samples',
      type: FILE_SYSTEM_TYPES.FOLDER,
      children: sounds
    });
  }

  // Only add "DAWG Library" folder if there's actual content (manifest files, packs, or system assets)
  if (dawgLibraryChildren.length > 0 || (manifest && manifest.directories && manifest.directories.length > 0)) {
    rootChildren.push({
      id: 'folder-dawg-library',
      name: 'DAWG Library',
      type: FILE_SYSTEM_TYPES.FOLDER,
      children: dawgLibraryChildren.length > 0
        ? dawgLibraryChildren
        : []
    });
  }

  // ✅ DYNAMIC: "Loops" folder will be added when patterns are exported
  // For now, we don't create it unless there are exported loops

  return {
    id: 'root',
    name: 'Kullanıcı Dosyaları',
    type: FILE_SYSTEM_TYPES.FOLDER,
    children: rootChildren
  };
}

// ✅ DYNAMIC: Initialize with empty tree, will be populated after manifest, user assets, and system assets load
const initialFileTree = buildFileTreeFromManifest(null, [], [], []);

/** In portions the server takes. */
async function inPortions(ids, ask) {
  const all = { done: [], failed: [] };
  for (let i = 0; i < ids.length; i += MANY) {
    const { done, failed, ...rest } = await ask(ids.slice(i, i + MANY));
    all.done.push(...done);
    all.failed.push(...failed);
    Object.assign(all, rest);
  }
  return all;
}

const sayFailed = (key, error) => apiClient.showToast(`${translate(key)}: ${whyNot(error)}`, 'error', 6000);
const memberId = () => useAuthStore.getState().user?.id;

let loading = null; // the newest loading of the member's sounds: an older one may come back later

/** The tree from what is there, and nothing chosen any more that is gone. */
const rebuild = () => useFileBrowserStore.setState((state) => {
  const fileTree = buildFileTreeFromManifest(state.manifest, state.userAssets, state.systemAssets, state.systemPacks);
  return { fileTree, selectedNode: state.selectedNode && findNode(fileTree, state.selectedNode.id) };
});

async function withManifest() {
  if (useFileBrowserStore.getState().manifest) return;
  const manifest = await loadAudioManifest();
  if (manifest) useFileBrowserStore.setState({ manifest });
}

/** Marks rows while the server works on them. */
async function busyWith(ids, work) {
  const mark = (on) => useFileBrowserStore.setState((state) => {
    const busy = new Set(state.busy);
    ids.forEach((id) => (on ? busy.add(id) : busy.delete(id)));
    return { busy };
  });
  mark(true);
  try {
    await work();
  } finally {
    mark(false);
  }
}

export const useFileBrowserStore = create((set, get) => ({
  fileTree: initialFileTree,
  manifest: null,
  manifestLoaded: false,
  selectedNode: null, // the one pressed last: it is heard, and the place for uploads
  arrived: null, // id of the row an upload lit: it was not chosen as a place for the next one
  picked: new Set(), // ids of the rows that are lit, the pressed one too
  closed: new Set(), // ids of folders
  closedInSearch: null, // instead of `closed` during a search, which starts with all of them open
  busy: new Set(), // ids the server is working on
  member: null, // whose sounds these are
  quota: null,
  userAssets: [],
  userAssetsLoaded: false,
  userAssetsError: null, // why the last loading failed; what was there stays
  systemAssets: [],
  systemPacks: [],
  systemAssetsLoaded: false,
  systemAssetsError: null,
  isBrowserVisible: !isCompactStudio(),

  setSelectedNode: (node) => set({ selectedNode: node, arrived: null, picked: new Set(node ? [node.id] : []) }),
  setPicked: (ids) => set({ picked: new Set(ids) }),
  /** @param {boolean} [open] otherwise the other way round */
  toggleFolder: (id, open) => set((state) => {
    const [now, closed] = [new Set(state.closedInSearch), new Set(state.closed)];
    const shown = state.closedInSearch ? now : closed;
    if (open ?? shown.has(id)) {
      now.delete(id);
      closed.delete(id);
    } else shown.add(id);
    return { closed, closedInSearch: state.closedInSearch && now };
  }),
  toggleBrowser: () => set(state => ({ isBrowserVisible: !state.isBrowserVisible })),
  setBrowserVisible: (visible) => set({ isBrowserVisible: visible }),

  loadAudioManifest: async () => {
    const manifest = await loadAudioManifest();
    if (manifest) set({ manifest });
    set({ manifestLoaded: true });
    rebuild();
  },

  // The sounds of DAWG, for everybody
  loadSystemAssets: async () => {
    try {
      const [{ assets = [] }, { packs = [] }] = await Promise.all([
        throughDrops(() => apiClient.listSystemAssets({ isActive: true, limit: 1000 })),
        throughDrops(() => apiClient.listSystemPacks({ isActive: true, limit: 100 })),
        withManifest(),
      ]);
      set({ systemAssets: assets, systemPacks: packs, systemAssetsLoaded: true, systemAssetsError: null });
      rebuild();
      return { assets, packs };
    } catch (error) {
      console.error('Failed to load system assets:', error);
      set({ systemAssetsError: whyNot(error) });
      return { assets: [], packs: [] };
    }
  },

  loadStorageQuota: async () => {
    const member = memberId();
    try {
      const quota = await throughDrops(() => apiClient.getStorageQuota());
      if (member === memberId()) set({ quota });
      return quota;
    } catch (error) {
      console.error('Failed to load storage quota:', error);
      return null;
    }
  },

  /** All sounds and folders of the member, however many. On a failure the old ones stay and `userAssetsError` tells why. */
  loadUserAssets: () => {
    const member = memberId();
    const mine = (async () => {
      try {
        const assets = new Map();
        for (let offset = 0, total = 1; offset < total;) {
          const page = await throughLimit(() => throughDrops(() => apiClient.listAssets({ limit: MANY, offset })));
          for (const asset of page.assets || []) assets.set(asset.id, asset);
          offset += page.assets?.length || Infinity;
          total = page.total ?? 0;
        }
        await withManifest();
        if (loading !== mine) return loading ?? [];
        if (member !== memberId()) return [];
        set({ userAssets: [...assets.values()], userAssetsLoaded: true, userAssetsError: null });
        rebuild();
      } catch (error) {
        if (loading !== mine) return loading ?? [];
        console.error('Failed to load user assets:', error);
        set({ userAssetsError: whyNot(error) });
      }
      return get().userAssets;
    })();
    loading = mine;
    return mine;
  },

  /** Nothing of a member stays when they leave. */
  changeMember: (member) => {
    loading = null;
    get().uploads.forEach(({ id }) => get().stopUpload(id));
    set({ member, userAssets: [], userAssetsLoaded: false, userAssetsError: null, quota: null, picked: new Set() });
    rebuild();
  },

  ...soundUploads(set, get),

  /** The library row of a sound, also when the library itself could not be loaded again. */
  soundNode: (id, name) => findNode(get().fileTree, id)
    ?? { id, type: FILE_SYSTEM_TYPES.FILE, name, url: normalizeAssetUrl('', id), readOnly: false, assetId: id },

  /** Shows where an upload went: the sound itself, or the folder of a pack, `depth` folders above it. */
  showUploaded: (sound, depth) => {
    let node = sound;
    for (let i = 0; i < depth; i++) node = findNode(get().fileTree, node.parentFolderId) ?? node;
    for (let id = node.parentFolderId; id; id = findNode(get().fileTree, id)?.parentFolderId) get().toggleFolder(id, true);
    get().setSelectedNode(node);
    set({ arrived: node.id });
  },

  /** @returns {Promise<string|null>} the id of the new folder, whose name is then asked for */
  createFolder: async (parentId = null) => {
    const { isAuthenticated, isGuest } = useAuthStore.getState();
    if (!isAuthenticated || isGuest) {
      apiClient.showToast(translate('browser.signIn'), 'info', 5000);
      return null;
    }
    const taken = new Set(get().userAssets
      .filter((a) => a.mime_type === 'folder' && (a.parent_folder_id ?? null) === parentId).map((a) => sameName(a.filename)));
    const base = translate('browser.newFolder');
    let name = base;
    for (let n = 2; taken.has(sameName(name)); n++) name = `${base} (${n})`;
    try {
      const folder = await apiClient.createFolder(name, parentId);
      if (parentId) get().toggleFolder(parentId, true);
      await get().loadUserAssets();
      return folder.id;
    } catch (error) {
      sayFailed('browser.createFailed', error);
      get().loadUserAssets(); // what stands in the way may come from another tab
      return null;
    }
  },

  /** What deleting these would take away, see apiClient.getAssetsUsage. */
  usageOf: async (ids) => {
    const all = { sounds: 0, bytes: 0, projects: new Map() };
    for (let i = 0; i < ids.length; i += MANY) {
      const { sounds, bytes, projects } = await apiClient.getAssetsUsage(ids.slice(i, i + MANY));
      all.sounds += sounds;
      all.bytes += bytes;
      projects.forEach((project) => all.projects.set(project.id, project));
    }
    return { ...all, projects: [...all.projects.values()] };
  },

  /** Deletes sounds and folders, folders with everything in them. Throws when it could not be done: the window that asked says so. */
  deleteNodes: async (ids) => {
    try {
      const { quota } = await inPortions(ids, (some) => apiClient.deleteAssets(some)); // failed ones were gone already
      if (quota) set({ quota });
    } finally {
      // Also after a failure: an answer that got lost does not mean that nothing was deleted
      await get().loadUserAssets();
    }
  },

  renameNode: async (nodeId, newName) => {
    const node = findNode(get().fileTree, nodeId);
    const name = newName?.trim();
    if (!isOwn(node) || !name || name === node.name) return;
    await busyWith([nodeId], async () => {
      try {
        await apiClient.renameAsset(nodeId, name);
      } catch (error) {
        sayFailed('browser.renameFailed', error);
      }
      await get().loadUserAssets();
    });
  },

  /** @param {string|null} targetId null: out of every folder */
  moveNodes: async (ids, targetId) => {
    const moving = ids.map((id) => findNode(get().fileTree, id))
      .filter((node) => isOwn(node) && node.id !== targetId && node.parentFolderId !== targetId).map((node) => node.id);
    if (!moving.length) return;
    await busyWith(moving, async () => {
      try {
        const { failed } = await inPortions(moving, (some) => apiClient.moveAssets(some, targetId));
        if (failed.length) {
          const why = [...new Set(failed.map(whyNot))].join(', ');
          apiClient.showToast(`${translate(moving.length === 1 ? 'browser.moveFailed' : 'browser.moveFailedMany', { n: failed.length })}: ${why}`, 'error', 6000);
        } else if (targetId) get().toggleFolder(targetId, true);
      } catch (error) {
        sayFailed('browser.moveFailed', error);
      }
      await get().loadUserAssets();
    });
  },
}));
