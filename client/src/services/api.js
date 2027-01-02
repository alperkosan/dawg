/**
 * API Client
 * Handles all API requests to backend
 * Tells the user, in their language, why a request failed; what succeeded is for the caller to say
 */

import { useAuthStore } from '../store/useAuthStore.js';
import { translate, useLocaleStore } from '../store/useLocaleStore.js';
import { formatBytes } from '../lib/utils/formatBytes.js';
import {
  startApiRequest,
  finishApiRequest,
  getRateLimitCooldownMs,
  logSkippedRequest,
} from '../lib/diagnostics/apiTelemetry.js';

// ✅ Production: Use relative path (same domain), Development: Use localhost
// ✅ FIX: Always use relative path in production (Vercel)
const getApiBaseUrl = () => {
  // If VITE_API_URL is explicitly set, use it
  if (import.meta.env.VITE_API_URL) {
    return import.meta.env.VITE_API_URL;
  }

  // Production: Always use relative path (works with Vercel)
  if (import.meta.env.PROD || import.meta.env.MODE === 'production') {
    return '/api';
  }

  // Development: Use Vite proxy
  return '/api';
};

const API_BASE_URL = getApiBaseUrl();

// ✅ Centralized API Endpoints
export const ENDPOINTS = {
  AUTH: {
    LOGIN: '/auth/login',
    REGISTER: '/auth/register',
    LOGOUT: '/auth/logout',
    ME: '/auth/me',
    REFRESH: '/auth/refresh',
  },
  PROJECTS: {
    LIST: '/projects',
    CREATE: '/projects',
    GET: (id) => `/projects/${id}`,
    UPDATE: (id) => `/projects/${id}`,
    DELETE: (id) => `/projects/${id}`,
  },
  PRESETS: {
    LIST: '/presets',
    CREATE: '/presets',
    GET: (id) => `/presets/${id}`,
    UPDATE: (id) => `/presets/${id}`,
    DELETE: (id) => `/presets/${id}`,
    DELETE_ADMIN: (id) => `/presets/admin/${id}`,
    DOWNLOAD: (id) => `/presets/${id}/download`,
    RATE: (id) => `/presets/${id}/rate`,
    MY_DOWNLOADS: '/presets/downloads/me',
  },
  ASSETS: {
    UPLOAD: '/assets/upload',
  },
  CO_PRODUCER: {
    SUGGESTIONS: '/co-producer/suggestions',
    GENERATE: '/co-producer/generate',
    STATUS: '/co-producer/status',
  }
};

const AUTH_STORAGE = 'dawg-auth-storage'; // the name in useAuthStore
export const MAX_PROJECT_SIZE = 64 * 1024 * 1024; // in server/src/services/chunkedUpload.ts
const LARGE_PROJECT = 4 * 1000 * 1000; // bytes; the server takes 4.5 MB in one request

// ✅ Toast notification handler (will be set by App.jsx)
let toastHandler = null;

export function setToastHandler(handler) {
  toastHandler = handler;
}

let pendingFailure = null; // { reason, timer }
function dropPendingFailure() {
  clearTimeout(pendingFailure?.timer);
  pendingFailure = null;
}

let renewing = null;
/** Another tab of the same member may have a newer token than this one */
function storedToken(userId) {
  try {
    const { state } = JSON.parse(localStorage.getItem(AUTH_STORAGE));
    return state.user?.id === userId ? state.accessToken : null;
  } catch {
    return null;
  }
}

function serverMessage(response, data) {
  const message = data.error?.message || data.message || `Request failed: ${response.status} ${response.statusText}`;
  const { details } = data.error || {};
  // A single wrong field is already the message itself
  const more = Array.isArray(details) ? details.map((d) => d.message).filter((d) => d && !message.includes(d)).join(', ') : details?.message;
  return more && !message.includes(more) ? `${message} (${more})` : message;
}

const KNOWN_CODES = ['TIMEOUT', 'SESSION_ACTIVE', 'PROJECT_VERSION_CONFLICT', 'PROJECT_TOO_LARGE', 'STORAGE_FULL'];
const KNOWN_STATUS = [401, 403, 404, 413, 429];

/** Why a request failed, in the user's language. */
export function failureReason(error) {
  if (KNOWN_CODES.includes(error?.code)) return translate(`api.${error.code}`, error.values);
  const status = error?.status;
  if (!status) return translate(error instanceof TypeError ? 'api.offline' : 'api.failed');
  if (KNOWN_STATUS.includes(status)) return translate(`api.${status}`);
  return status >= 500 ? translate('api.500') : error.message;
}

class ApiClient {
  constructor() {
    this.baseURL = API_BASE_URL;
  }

  getToken() {
    return useAuthStore.getState().accessToken;
  }

  /**
   * Says something to the user. An error takes the place of the one this client was about to
   * show for the same failure: the caller knows what was tried, the request knows why it failed,
   * and the user reads both in one message.
   * @param {{ label: string, onClick: Function }} [action] A button in the message, such as Undo
   */
  showToast(message, type = 'info', duration = 4000, action) {
    let text = message;
    if (type === 'error' && pendingFailure) {
      if (!text.includes(pendingFailure.reason)) text = `${text}: ${pendingFailure.reason}`;
      dropPendingFailure();
    }
    toastHandler?.(text, type, duration, action);
  }

  /** A failure nobody else has told the user about by the time its callers have heard of it. */
  _reportFailure(error) {
    dropPendingFailure();
    const reason = failureReason(error);
    pendingFailure = { reason, timer: setTimeout(() => { pendingFailure = null; toastHandler?.(reason, 'error', 6000); }, 60) };
  }

  /**
   * A new access token for the one the server no longer takes. One request for everybody who
   * waits, and one at a time over all tabs: each renewal uses up the cookie of the one before.
   * @returns {Promise<string|null>} null: the user has to sign in again
   */
  renewToken(refused) {
    renewing ||= (async () => {
      const renew = async () => {
        const { user, accessToken, setUser } = useAuthStore.getState();
        if (accessToken !== refused) return accessToken;
        const stored = storedToken(user?.id);
        const token = stored && stored !== refused ? stored : (await this.refreshToken()).accessToken;
        if (token) setUser(user, token);
        return token || null;
      };
      try {
        return await (globalThis.navigator?.locks ? navigator.locks.request('dawg-renew-token', renew) : renew());
      } catch {
        return null;
      } finally {
        renewing = null;
      }
    })();
    return renewing;
  }

  /**
   * @param {boolean} [options.suppressToasts] The caller tells the user itself, or nobody has to
   * @param {number} [options.timeoutMs] Give up after this long
   * Success is never announced here: only the caller knows, in the user's language, what was done.
   */
  async request(endpoint, options = {}) {
    const { suppressToasts = false, timeoutMs, ...rest } = options;
    const method = (rest.method || 'GET').toUpperCase();

    // Smart 429 Circuit Breaker: skip passive background GETs while rate-limit cooldown is active
    const cooldownMs = getRateLimitCooldownMs();
    if (cooldownMs > 0 && method === 'GET' && suppressToasts) {
      const reason = `Rate-limit cooldown active (${Math.ceil(cooldownMs / 1000)}s left)`;
      logSkippedRequest(method, endpoint, reason);
      throw Object.assign(new Error(reason), { status: 429, skipped: true });
    }

    const token = this.getToken();
    try {
      return await this._send(endpoint, method, rest, token, timeoutMs);
    } catch (error) {
      let failure = error;
      // The access token lives a day, the session a week: an open tab outlives its token
      if (error.status === 401 && token && !endpoint.startsWith('/auth/')) {
        const renewed = await this.renewToken(token);
        if (renewed) {
          try {
            return await this._send(endpoint, method, rest, renewed, timeoutMs);
          } catch (again) {
            failure = again;
          }
        }
      }
      // Leaving a room or changing projects intentionally cancels in-flight reads.
      if (rest.signal?.aborted) throw failure;
      if (failure.status) console.error('API request failed:', failure);
      if (!suppressToasts) this._reportFailure(failure);
      throw failure;
    }
  }

  async _send(endpoint, method, options, token, timeoutMs) {
    const telemetry = startApiRequest(method, endpoint);
    const limit = timeoutMs && AbortSignal.timeout(timeoutMs);
    const signal = limit && options.signal ? AbortSignal.any([limit, options.signal]) : limit || options.signal;
    let response, data;
    try {
      response = await fetch(`${this.baseURL}${endpoint}`, {
        ...options,
        ...(signal && { signal }),
        headers: {
          // None without a body (e.g. refresh), and the browser writes the one of a form itself
          ...(options.body !== undefined && !(options.body instanceof FormData) && { 'Content-Type': 'application/json' }),
          ...(token && { Authorization: `Bearer ${token}` }),
          ...options.headers,
        },
      });
      data = await response.json().catch((error) => {
        if (signal?.aborted) throw error;
        return {};
      });
    } catch (error) {
      if (options.signal?.aborted) {
        finishApiRequest(telemetry, { status: 'CANCELLED' });
        throw error;
      }
      if (limit?.aborted) error = Object.assign(new Error('The server did not answer in time'), { code: 'TIMEOUT' });
      finishApiRequest(telemetry, { status: 'NET_ERR', error: error?.message || 'Network error' });
      throw error;
    }

    if (!response.ok) {
      const error = Object.assign(new Error(serverMessage(response, data)), {
        status: response.status,
        code: data.error?.code || data.code,
      });
      finishApiRequest(telemetry, { status: response.status, headers: response.headers, error: error.message });
      throw error;
    }
    finishApiRequest(telemetry, { status: response.status, headers: response.headers });
    return data;
  }

  // Auth endpoints
  async register(userData) {
    return this.request('/auth/register', {
      method: 'POST',
      body: JSON.stringify(userData),
    });
  }

  async login(email, password) {
    return this.request(ENDPOINTS.AUTH.LOGIN, {
      method: 'POST',
      body: JSON.stringify({ email, password }),
      credentials: 'include', // For refresh token cookie
    });
  }

  async refreshToken() {
    return this.request(ENDPOINTS.AUTH.REFRESH, {
      method: 'POST',
      credentials: 'include', // For refresh token cookie
    });
  }

  async logout() {
    return this.request(ENDPOINTS.AUTH.LOGOUT, {
      method: 'POST',
      credentials: 'include',
    });
  }

  async getCurrentUser() {
    return this.request(ENDPOINTS.AUTH.ME, { suppressToasts: true });
  }

  // Project endpoints
  async getProjects(params = {}, options) {
    const queryString = new URLSearchParams(params).toString();
    return this.request(`${ENDPOINTS.PROJECTS.LIST}?${queryString}`, options);
  }

  async getProject(id, options) {
    return this.request(ENDPOINTS.PROJECTS.GET(id), options);
  }

  async createProject(projectData, { suppressToasts = false } = {}) {
    return this.request(ENDPOINTS.PROJECTS.CREATE, {
      method: 'POST',
      suppressToasts,
      body: await this._projectBody(projectData),
    });
  }

  async updateProject(id, projectData, { suppressToasts = false } = {}) {
    return this.request(ENDPOINTS.PROJECTS.UPDATE(id), {
      method: 'PUT',
      suppressToasts,
      body: await this._projectBody(projectData),
    });
  }

  /** A project of any size: one that is too large for a request goes ahead in pieces, and the request only names it. */
  async _projectBody(project) {
    const body = JSON.stringify(project);
    if (!project.projectData || body.length < LARGE_PROJECT / 3) return body; // a letter is three bytes at most
    if (new Blob([body]).size < LARGE_PROJECT) return body;
    const { projectData, ...rest } = project;
    const file = new Blob([JSON.stringify(projectData)]), id = crypto.randomUUID();
    if (file.size > MAX_PROJECT_SIZE) {
      const { locale } = useLocaleStore.getState();
      throw Object.assign(new Error('The project is too large to save'), {
        code: 'PROJECT_TOO_LARGE',
        values: { size: formatBytes(file.size, locale), limit: formatBytes(MAX_PROJECT_SIZE, locale) },
      });
    }
    const { uploadInChunks } = await import('../lib/services/uploadService.js');
    await uploadInChunks(file, `/projects/data/${id}/chunks`);
    return JSON.stringify({ ...rest, dataUpload: { id, size: file.size } });
  }

  /**
   * Upload client-side rendered project preview audio
   */
  async renderProjectPreview(projectId, renderData) {
    // ✅ FIX: Support both base64 (legacy) and multipart/form-data (streaming)
    // If renderData.audioFile is a Blob/File, use multipart upload
    // Otherwise, use base64 JSON (legacy)
    if (renderData.audioFile && renderData.audioFile instanceof Blob) {
      const formData = new FormData();
      // ✅ CRITICAL: Add fields FIRST, then file LAST
      // This ensures fields are read before file stream blocks the loop
      formData.append('duration', renderData.duration.toString());
      // ✅ Backend accepts any file field name ('file', 'audio', etc.)
      formData.append('file', renderData.audioFile, `${projectId}-preview.wav`);

      return this.request(`/projects/${projectId}/upload-preview`, {
        method: 'POST',
        body: formData,
        // Don't set Content-Type header, browser will set it with boundary
        headers: {},
      });
    } else {
      // Legacy: base64 JSON
      return this.request(`/projects/${projectId}/upload-preview`, {
        method: 'POST',
        body: JSON.stringify(renderData),
      });
    }
  }

  // The window that asks for these shows the wait and the failure itself
  async deleteProject(id) {
    return this.request(ENDPOINTS.PROJECTS.DELETE(id), { method: 'DELETE', suppressToasts: true, timeoutMs: 30_000 });
  }

  /**
   * Many projects in one request.
   * @param {'trash'|'restore'|'purge'} action purge deletes for good, and only out of the trash
   * @returns {Promise<{ done: string[], failed: { id: string, code: string }[] }>}
   */
  async changeProjects(action, ids) {
    return this.request(`/projects/${action}`, {
      method: 'POST', body: JSON.stringify({ ids }), suppressToasts: true, timeoutMs: 30_000,
    });
  }

  // The member's own sounds. The library says itself what went wrong, where the sounds are
  async _assets(path, method = 'GET', body, options) {
    return this.request(`/assets${path}`, {
      method, suppressToasts: true, timeoutMs: 30_000, ...(body && { body: JSON.stringify(body) }), ...options,
    });
  }

  async getStorageQuota() {
    return this._assets('/quota');
  }

  /** One page; `total` in the answer is how many there are. */
  async listAssets(params = {}) {
    return this._assets(`?${new URLSearchParams(params)}`);
  }

  async requestUpload(fileData) {
    return this._assets('/upload/request', 'POST', fileData);
  }

  async completeUpload(assetId) {
    return this._assets(`/upload/complete/${assetId}`, 'POST', undefined, { timeoutMs: 60_000 });
  }

  /** Takes back an upload that broke off. */
  async cancelUpload(assetId) {
    return this._assets(`/${assetId}`, 'DELETE');
  }

  /**
   * What would go with these sounds and folders.
   * @returns {Promise<{ sounds: number, bytes: number, projects: { id: string, title: string, inTrash: boolean }[] }>}
   */
  async getAssetsUsage(ids) {
    return this._assets('/usage', 'POST', { ids });
  }

  /**
   * Many sounds and folders in one request, folders with everything in them.
   * @returns {Promise<{ done: string[], failed: { id: string, code: string }[], quota: object }>}
   */
  async deleteAssets(ids) {
    return this._assets('/delete', 'POST', { ids });
  }

  /** @param {string|null} parentFolderId null: out of every folder */
  async moveAssets(ids, parentFolderId) {
    return this._assets('/move', 'POST', { ids, parentFolderId });
  }

  async renameAsset(assetId, newName) {
    return this._assets(`/${assetId}/rename`, 'PATCH', { newName });
  }

  async createFolder(name, parentFolderId) {
    return this._assets('/folders', 'POST', { name, parentFolderId });
  }

  /**
   * The folders of a pack, such as ['Drums', 'Kicks']. Those that are there already are used.
   * @returns {Promise<{ ids: string[] }>} the last folder of each path
   */
  async ensureFolders(paths, parentFolderId) {
    return this._assets('/folders/paths', 'POST', { paths, parentFolderId });
  }

  // System Assets (DAWG Library) - passive background discovery should not spam error toasts when offline
  async listSystemAssets(params = {}) {
    const cleanParams = Object.fromEntries(
      Object.entries(params).filter(([, value]) => value !== undefined && value !== null)
    );
    const queryString = new URLSearchParams(cleanParams).toString();
    return this.request(`/assets/system?${queryString}`, {
      method: 'GET',
      suppressToasts: true,
    });
  }

  async getSystemAsset(assetId) {
    return this.request(`/assets/system/${assetId}`, {
      method: 'GET',
    });
  }

  async listSystemPacks(params = {}) {
    const queryParams = { ...params };
    delete queryParams.isActive;
    const cleanParams = Object.fromEntries(
      Object.entries(queryParams).filter(([, value]) => value !== undefined && value !== null)
    );
    const queryString = new URLSearchParams(cleanParams).toString();
    return this.request(`/assets/system/packs?${queryString}`, {
      method: 'GET',
      suppressToasts: true,
    });
  }

  async getSystemPack(packId) {
    return this.request(`/assets/system/packs/${packId}`, {
      method: 'GET',
    });
  }

  async listSystemCategories() {
    return this.request(`/assets/system/categories`, {
      method: 'GET',
      suppressToasts: true,
    });
  }

  async updateSystemCategory(categoryId, updates) {
    return this.request(`/assets/admin/system/categories/${categoryId}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  }

  async trackSystemAssetUsage(assetId, usageType, projectId) {
    return this.request(`/assets/system/${assetId}/usage`, {
      method: 'POST',
      body: JSON.stringify({ usageType, projectId }),
    });
  }

  async requestSystemAssetUpload(payload) {
    return this.request(`/assets/admin/system/assets/upload/request`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async completeSystemAssetUpload(payload) {
    return this.request(`/assets/admin/system/assets/upload/complete`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // ============================================
  // Media Panel API (Feed, Interactions, Notifications)
  // ============================================

  /**
   * Get feed projects
   */
  async getFeed(filters = {}) {
    const params = new URLSearchParams();
    if (filters.page) params.append('page', filters.page);
    if (filters.limit) params.append('limit', filters.limit);
    if (filters.sort) params.append('sort', filters.sort);
    if (filters.filter) params.append('filter', filters.filter);
    if (filters.genre) params.append('genre', filters.genre);

    const queryString = params.toString();
    return this.request(`/feed${queryString ? `?${queryString}` : ''}`, {
      method: 'GET',
    });
  }

  /**
   * Get trending projects
   */
  async getTrending(periodOrOptions = '24h', limit = 20) {
    const params = new URLSearchParams();
    if (typeof periodOrOptions === 'object' && periodOrOptions !== null) {
      const period = periodOrOptions.period || periodOrOptions.timeframe || '24h';
      const lim = periodOrOptions.limit || limit;
      params.append('period', period);
      params.append('limit', lim.toString());
    } else {
      params.append('period', periodOrOptions);
      params.append('limit', limit.toString());
    }

    return this.request(`/feed/trending?${params.toString()}`, {
      method: 'GET',
    });
  }

  /**
   * Like/unlike a project
   */
  async toggleLike(projectId) {
    return this.request(`/interactions/projects/${projectId}/like`, {
      method: 'POST',
    });
  }

  /**
   * Add comment to project
   */
  async addComment(projectId, content, parentId = null) {
    const body = { content };
    // Only include parentId if it's not null/undefined
    if (parentId) {
      body.parentId = parentId;
    }
    return this.request(`/interactions/projects/${projectId}/comments`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  /**
   * Get comments for project
   */
  async getComments(projectId, page = 1, limit = 50) {
    const params = new URLSearchParams();
    params.append('page', page.toString());
    params.append('limit', limit.toString());

    return this.request(`/interactions/projects/${projectId}/comments?${params.toString()}`, {
      method: 'GET',
    });
  }

  async updateComment(commentId, content) {
    return this.request(`/interactions/comments/${commentId}`, {
      method: 'PATCH',
      body: JSON.stringify({ content }),
    });
  }

  async deleteComment(commentId) {
    return this.request(`/interactions/comments/${commentId}`, { method: 'DELETE' });
  }

  /**
   * The user's own activity: 'liked' | 'commented' | 'shared' | 'remixes' | 'playlisted'
   */
  async getInteractions(kind, { page = 1, limit = 20 } = {}) {
    return this.request(`/interactions/${kind}?page=${page}&limit=${limit}`);
  }

  async reportProject(projectId, reason) {
    return this.request(`/interactions/projects/${projectId}/report`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  }

  // Playlists
  async getPlaylists(projectId) {
    return this.request(`/playlists${projectId ? `?projectId=${projectId}` : ''}`);
  }

  async createPlaylist(name) {
    return this.request('/playlists', { method: 'POST', body: JSON.stringify({ name }) });
  }

  async setInPlaylist(playlistId, projectId, included) {
    return this.request(`/playlists/${playlistId}/projects/${projectId}`, { method: included ? 'PUT' : 'DELETE' });
  }

  /**
   * Share project
   */
  async shareProject(projectId, platform = null) {
    return this.request(`/interactions/projects/${projectId}/share`, {
      method: 'POST',
      body: JSON.stringify({ platform }),
    });
  }

  /**
   * Somebody pressed play on a published song
   */
  async countPlay(projectId) {
    return this.request(`/interactions/projects/${projectId}/play`, { method: 'POST', suppressToasts: true });
  }

  /**
   * Create remix
   */
  async createRemix(projectId, changesSummary = null, credits = null) {
    return this.request(`/interactions/projects/${projectId}/remix`, {
      method: 'POST',
      body: JSON.stringify({ changesSummary, credits }),
    });
  }

  /**
   * Follow/unfollow user
   */
  async toggleFollow(userId) {
    return this.request(`/interactions/users/${userId}/follow`, {
      method: 'POST',
    });
  }

  /**
   * Get notifications
   */
  async getNotifications(filters = {}) {
    const params = new URLSearchParams();
    if (filters.page) params.append('page', filters.page);
    if (filters.limit) params.append('limit', filters.limit);
    if (filters.unreadOnly !== undefined) params.append('unreadOnly', filters.unreadOnly.toString());
    if (filters.type) params.append('type', filters.type);

    const queryString = params.toString();
    return this.request(`/notifications${queryString ? `?${queryString}` : ''}`, {
      method: 'GET',
    });
  }

  /**
   * Mark notification as read
   */
  async markNotificationAsRead(notificationId) {
    return this.request(`/notifications/${notificationId}/read`, {
      method: 'PUT',
    });
  }

  /**
   * Mark all notifications as read
   */
  async markAllNotificationsAsRead() {
    return this.request('/notifications/read-all', {
      method: 'PUT',
    });
  }

  /**
   * Delete notification
   */
  async deleteNotification(notificationId) {
    return this.request(`/notifications/${notificationId}`, {
      method: 'DELETE',
    });
  }

  /**
   * Get notification settings
   */
  async getNotificationSettings() {
    return this.request('/notifications/settings', {
      method: 'GET',
    });
  }

  /**
   * Update notification settings
   */
  async updateNotificationSettings(settings) {
    return this.request('/notifications/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
  }

  // Preset endpoints
  async getPresets(params = {}) {
    // Filter out undefined/null values
    const cleanParams = Object.fromEntries(
      Object.entries(params).filter(([, v]) => v != null)
    );
    const queryString = new URLSearchParams(cleanParams).toString();
    return this.request(`${ENDPOINTS.PRESETS.LIST}${queryString ? `?${queryString}` : ''}`);
  }

  async getMyDownloads(params = {}) {
    // Filter out undefined/null values
    const cleanParams = Object.fromEntries(
      Object.entries(params).filter(([, v]) => v != null)
    );
    const queryString = new URLSearchParams(cleanParams).toString();
    return this.request(`${ENDPOINTS.PRESETS.MY_DOWNLOADS}${queryString ? `?${queryString}` : ''}`);
  }

  async downloadPreset(presetId) {
    return this.request(ENDPOINTS.PRESETS.DOWNLOAD(presetId), {
      method: 'POST',
    });
  }

  async ratePreset(presetId, rating) {
    return this.request(ENDPOINTS.PRESETS.RATE(presetId), {
      method: 'POST',
      body: JSON.stringify({ rating }),
    });
  }

  async uploadPreset(presetData) {
    return this.request(ENDPOINTS.PRESETS.CREATE, {
      method: 'POST',
      body: JSON.stringify(presetData),
    });
  }

  async deletePreset(presetId) {
    return this.request(ENDPOINTS.PRESETS.DELETE(presetId), {
      method: 'DELETE',
    });
  }

  async deletePresetAdmin(presetId) {
    return this.request(ENDPOINTS.PRESETS.DELETE_ADMIN(presetId), {
      method: 'DELETE',
    });
  }

  // Admin endpoints
  async uploadSystemAsset(formData) {
    const token = this.getToken();
    return fetch(`${this.baseURL}/admin/system/assets`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
      },
      body: formData,
    }).then(async (response) => {
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error?.message || `Upload failed: ${response.statusText}`);
      }
      return response.json();
    });
  }

  async updateSystemAsset(assetId, updates) {
    return this.request(`/admin/system/assets/${assetId}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  }

  async deleteSystemAsset(assetId) {
    return this.request(`/admin/system/assets/${assetId}`, {
      method: 'DELETE',
    });
  }

  async createSystemPack(packData) {
    return this.request(`/assets/admin/system/packs`, {
      method: 'POST',
      body: JSON.stringify(packData),
    });
  }

  async updateSystemPack(packId, updates) {
    return this.request(`/assets/admin/system/packs/${packId}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  }

  async deleteSystemPack(packId) {
    return this.request(`/assets/admin/system/packs/${packId}`, {
      method: 'DELETE',
    });
  }

  // Co-Producer endpoints
  async getCoProducerSuggestions(context) {
    return this.request(ENDPOINTS.CO_PRODUCER.SUGGESTIONS, {
      method: 'POST',
      body: JSON.stringify(context),
    });
  }

  async generateCoProducerVariation(prompt, options = {}) {
    return this.request(ENDPOINTS.CO_PRODUCER.GENERATE, {
      method: 'POST',
      body: JSON.stringify({ prompt, ...options }),
    });
  }
}

export const apiClient = new ApiClient();
