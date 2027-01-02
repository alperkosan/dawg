/**
 * Unified Upload Service
 * Sends files through our own server in pieces; the CDN key never reaches the browser
 * Supports progress tracking, error handling, and multiple upload types
 */

import { throughDrops, throughLimit } from '@/lib/utils/throughDrops';

// Import apiClient dynamically to avoid circular dependencies
let apiClient;
async function getApiClient() {
  if (!apiClient) {
    const module = await import('@/services/api.js');
    apiClient = module.apiClient || module.default;
  }
  return apiClient;
}

/**
 * Upload configuration options
 */
export const UploadType = {
  USER_ASSET: 'user_asset',
  SYSTEM_ASSET: 'system_asset',
  PROJECT_PREVIEW: 'project_preview',
};

/**
 * Upload a file
 * 
 * @param {File|Blob} file - File to upload
 * @param {Object} options - Upload options
 * @param {string} options.type - Upload type (USER_ASSET, SYSTEM_ASSET, PROJECT_PREVIEW)
 * @param {Object} options.metadata - Additional metadata to send with upload
 * @param {Function} options.onProgress - Progress callback (progress: number 0-100)
 * @param {string} options.folderPath - Folder path (for user assets)
 * @param {string} options.parentFolderId - Parent folder ID (for user assets)
 * @param {string} options.sha256 - Of the contents, so the same file is found again (for user assets)
 * @param {AbortSignal} options.signal - Ends the upload and takes it back (for user assets)
 * @param {boolean} options.patient - Wait when there were too many requests, instead of failing (for user assets)
 * @param {string} options.projectId - Project ID (for project preview)
 * @param {number} options.duration - Duration in seconds (for project preview)
 * @returns {Promise<Object>} Upload result
 */
export async function uploadFile(file, options = {}) {
  const {
    type = UploadType.USER_ASSET,
    metadata = {},
    onProgress,
    folderPath = '/',
    parentFolderId = null,
    sha256,
    signal,
    patient,
    projectId,
    duration,
  } = options;

  try {
    // Validate file
    if (!file || !(file instanceof File || file instanceof Blob)) {
      throw new Error('Invalid file provided');
    }

    // Handle different upload types
    switch (type) {
      case UploadType.USER_ASSET:
        return await uploadUserAsset(file, { folderPath, parentFolderId, sha256, signal, patient, onProgress });
      
      case UploadType.SYSTEM_ASSET:
        return await uploadSystemAsset(file, { metadata, onProgress });
      
      case UploadType.PROJECT_PREVIEW:
        return await uploadProjectPreview(file, { projectId, duration, onProgress });
      
      default:
        throw new Error(`Unknown upload type: ${type}`);
    }
  } catch (error) {
    if (!signal?.aborted) console.error('Upload failed:', error);
    throw error;
  }
}

/** Only an upload somebody watches waits for the connection to come back: a save has to say at once that it failed */
const resend = (load, { signal, patient }) => (patient || navigator.onLine !== false ? throughDrops(load, signal) : load());

/** Must not exceed CHUNK_SIZE in server/src/services/chunkedUpload.ts */
export const CHUNK_SIZE = 4 * 1024 * 1024;

/**
 * Send a file in pieces, so no request is above the 4.5 MB serverless limit.
 * A piece that was dropped, or refused because the token ran out, is sent again: each one has its number.
 * @param {string} path - Address of the pieces, e.g. "/assets/upload/{id}/chunks"
 */
export async function uploadInChunks(file, path, onProgress, { signal, patient } = {}) {
  const api = await getApiClient();
  for (let index = 0, start = 0; start < file.size; index++, start += CHUNK_SIZE) {
    signal?.throwIfAborted();
    const chunk = file.slice(start, start + CHUNK_SIZE);
    const send = (token) => resend(() => sendPiece(`${api.baseURL}${path}/${index}`, chunk, {
      token,
      signal,
      onProgress: (percent) => onProgress?.(((start + (chunk.size * percent) / 100) / file.size) * 100),
    }), { signal, patient });
    const sendRenewed = async () => {
      const token = api.getToken();
      try {
        await send(token);
      } catch (error) {
        const renewed = error.status === 401 && token && await api.renewToken(token);
        if (!renewed) throw error;
        await send(renewed);
      }
    };
    await (patient ? throughLimit(sendRenewed, signal) : sendRenewed());
  }
}

const audioType = (file) => (file.type?.startsWith('audio/') ? file.type : 'audio/wav');

async function uploadUserAsset(file, { folderPath, parentFolderId, sha256, signal, patient, onProgress }) {
  const api = await getApiClient();
  const ask = (request) => {
    const surely = () => resend(request, { signal, patient });
    return patient ? throughLimit(surely, signal) : surely();
  };
  signal?.throwIfAborted();
  const { assetId } = await ask(() => api.requestUpload({
    filename: file.name,
    size: file.size,
    mimeType: audioType(file),
    folderPath,
    parentFolderId: parentFolderId || null,
    ...(sha256 && { sha256 }),
  }));

  try {
    await uploadInChunks(file, `/assets/upload/${assetId}/chunks`, onProgress, { signal, patient });
    signal?.throwIfAborted();
    return await ask(() => api.completeUpload(assetId));
  } catch (error) {
    await api.cancelUpload(assetId).catch(() => {}); // else the server frees its room after an hour
    throw error;
  }
}

/**
 * Upload system asset (admin panel)
 */
async function uploadSystemAsset(file, { metadata = {}, onProgress }) {
  const api = await getApiClient();
  const filename = metadata.filename || file.name;
  const mimeType = audioType(file);
  const categoryId = metadata.categoryId || undefined;
  const packId = metadata.packId || undefined;

  const { assetId } = await api.requestSystemAssetUpload({ filename, size: file.size, mimeType, categoryId, packId });
  await uploadInChunks(file, `/assets/admin/system/assets/upload/${assetId}/chunks`, onProgress);

  return api.completeSystemAssetUpload({
    assetId,
    filename,
    mimeType,
    fileSize: file.size,
    name: metadata.name || file.name,
    description: metadata.description,
    categoryId,
    packId,
    bpm: metadata.bpm,
    keySignature: metadata.keySignature,
    tags: metadata.tags,
    isPremium: metadata.isPremium ?? false,
    isFeatured: metadata.isFeatured ?? false,
    isActive: metadata.isActive ?? true,
  });
}

async function uploadProjectPreview(file, { projectId, duration, onProgress }) {
  if (!projectId || !duration) {
    throw new Error('Project ID and duration are required for project preview upload');
  }
  const api = await getApiClient();
  await uploadInChunks(file, `/projects/${projectId}/preview/chunks`, onProgress);
  return api.request(`/projects/${projectId}/preview/complete`, {
    method: 'POST',
    body: JSON.stringify({ size: file.size, duration }),
  });
}

const STALLED_MS = 60_000; // also as long as the server may take to store a piece

/** XMLHttpRequest, because fetch does not tell how much of a body is sent */
function sendPiece(url, piece, { token, signal, onProgress }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const dropped = () => done(reject, new TypeError('Network error during upload')); // see throughDrops
    let stalled = setTimeout(() => xhr.abort(), STALLED_MS);
    const cancel = () => xhr.abort();
    const done = (settle, value) => {
      clearTimeout(stalled);
      signal?.removeEventListener('abort', cancel);
      settle(value);
    };

    xhr.upload.addEventListener('progress', (e) => {
      clearTimeout(stalled);
      stalled = setTimeout(() => xhr.abort(), STALLED_MS);
      if (e.lengthComputable) onProgress?.((e.loaded / e.total) * 100);
    });
    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) return done(resolve);
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* not from our server */ }
      const message = data.error?.message || data.message || `Upload failed: ${xhr.status} ${xhr.statusText}`;
      return done(reject, Object.assign(new Error(message), { status: xhr.status, code: data.error?.code }));
    });
    xhr.addEventListener('error', dropped);
    xhr.addEventListener('abort', () => (signal?.aborted ? done(reject, signal.reason) : dropped()));

    signal?.addEventListener('abort', cancel, { once: true });
    xhr.open('PUT', url);
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.send(piece);
  });
}
