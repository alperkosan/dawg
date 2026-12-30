/**
 * Unified Upload Service
 * Sends files through our own server in pieces; the CDN key never reaches the browser
 * Supports progress tracking, error handling, and multiple upload types
 */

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
 * @param {string} options.endpoint - Server endpoint for upload (if not using direct CDN)
 * @param {Object} options.metadata - Additional metadata to send with upload
 * @param {Function} options.onProgress - Progress callback (progress: number 0-100)
 * @param {string} options.folderPath - Folder path (for user assets)
 * @param {string} options.parentFolderId - Parent folder ID (for user assets)
 * @param {string} options.projectId - Project ID (for project preview)
 * @param {number} options.duration - Duration in seconds (for project preview)
 * @returns {Promise<Object>} Upload result
 */
export async function uploadFile(file, options = {}) {
  const {
    type = UploadType.USER_ASSET,
    endpoint,
    metadata = {},
    onProgress,
    folderPath = '/',
    parentFolderId = null,
    projectId,
    duration,
  } = options;

  try {
    // Validate file
    if (!file || !(file instanceof File || file instanceof Blob)) {
      throw new Error('Invalid file provided');
    }

    const fileSizeMB = file.size / (1024 * 1024);
    console.log(`📤 [UPLOAD] Starting upload: ${file.name} (${fileSizeMB.toFixed(2)}MB), type: ${type}`);

    // Handle different upload types
    switch (type) {
      case UploadType.USER_ASSET:
        return await uploadUserAsset(file, { folderPath, parentFolderId, onProgress });
      
      case UploadType.SYSTEM_ASSET:
        return await uploadSystemAsset(file, { metadata, onProgress });
      
      case UploadType.PROJECT_PREVIEW:
        return await uploadProjectPreview(file, { projectId, duration, onProgress });
      
      default:
        throw new Error(`Unknown upload type: ${type}`);
    }
  } catch (error) {
    console.error(`❌ [UPLOAD] Upload failed:`, error);
    throw error;
  }
}

/** Must not exceed CHUNK_SIZE in server/src/services/chunkedUpload.ts */
export const CHUNK_SIZE = 4 * 1024 * 1024;

/**
 * Send a file in pieces, so no request is above the 4.5 MB serverless limit.
 * @param {string} path - Address of the pieces, e.g. "/assets/upload/{id}/chunks"
 */
export async function uploadInChunks(file, path, onProgress) {
  const api = await getApiClient();
  for (let index = 0, start = 0; start < file.size; index++, start += CHUNK_SIZE) {
    const chunk = file.slice(start, start + CHUNK_SIZE);
    await uploadToServer(`${api.baseURL}${path}/${index}`, chunk, {
      method: 'PUT',
      contentType: 'application/octet-stream',
      onProgress: (percent) => onProgress?.(((start + (chunk.size * percent) / 100) / file.size) * 100),
    });
  }
}

const audioType = (file) => (file.type?.startsWith('audio/') ? file.type : 'audio/wav');

async function uploadUserAsset(file, { folderPath, parentFolderId, onProgress }) {
  const api = await getApiClient();
  const { assetId } = await api.requestUpload({
    filename: file.name,
    size: file.size,
    mimeType: audioType(file),
    folderPath,
    parentFolderId: parentFolderId || null,
  });

  try {
    await uploadInChunks(file, `/assets/upload/${assetId}/chunks`, onProgress);
    return await api.completeUpload(assetId);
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

/**
 * Upload to server with progress tracking
 */
async function uploadToServer(endpoint, body, { onProgress, method = 'POST', contentType } = {}) {
  const api = await getApiClient();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();

    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable && onProgress) {
        const percentComplete = (e.loaded / e.total) * 100;
        onProgress(percentComplete);
      }
    });

    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const response = xhr.responseText ? JSON.parse(xhr.responseText) : {};
          resolve(response);
        } catch (error) {
          resolve({ success: true });
        }
      } else {
        try {
          const error = JSON.parse(xhr.responseText);
          const errorMessage = error.error?.message || error.message || `Upload failed: ${xhr.statusText}`;
          reject(new Error(errorMessage));
        } catch {
          // Better error messages for common status codes
          let errorMessage = `Upload failed: ${xhr.status} ${xhr.statusText}`;
          if (xhr.status === 415) {
            errorMessage = 'Unsupported Media Type: Server expects multipart/form-data';
          } else if (xhr.status === 413) {
            errorMessage = 'File too large: Maximum file size exceeded';
          } else if (xhr.status === 400) {
            errorMessage = `Bad Request: ${xhr.responseText || xhr.statusText}`;
          }
          reject(new Error(errorMessage));
        }
      }
    });

    xhr.addEventListener('error', () => {
      reject(new Error('Network error during upload'));
    });

    xhr.addEventListener('abort', () => {
      reject(new Error('Upload cancelled'));
    });

    xhr.open(method, endpoint);
    xhr.setRequestHeader('Authorization', `Bearer ${api.getToken()}`);
    if (contentType) xhr.setRequestHeader('Content-Type', contentType);
    xhr.send(body);
  });
}

