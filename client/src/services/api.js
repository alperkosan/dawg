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

let pendingFailure = null; // { reason, timer, action }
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

const KNOWN_CODES = ['TIMEOUT', 'SESSION_ACTIVE', 'PROJECT_VERSION_CONFLICT', 'PROJECT_TOO_LARGE', 'STORAGE_FULL', 'VALIDATION_ERROR', 'INVALID_ID',
  'EMAIL_TAKEN', 'USERNAME_TAKEN', 'WRONG_CREDENTIALS', 'ACCOUNT_INACTIVE', 'SLUG_TAKEN', 'PACK_NOT_EMPTY'];
const KNOWN_STATUS = [401, 403, 404, 413, 429];

/** Why a request failed, in the user's language. */
export function failureReason(error) {
  if (KNOWN_CODES.includes(error?.code)) return translate(`api.${error.code}`, error.values);
  const status = error?.status;
  if (!status) return translate(error instanceof TypeError ? 'api.offline' : 'api.failed');
  if (status === 401 && !useAuthStore.getState().user) return translate('api.signIn');
  if (KNOWN_STATUS.includes(status)) return translate(`api.${status}`);
  return status >= 500 ? translate('api.500') : error.message;
}

/** A button for the message. Signing in right here keeps what is open; signing out first would reload the page. */
const signInAgain = (error) => (error?.status === 401
  ? { label: translate('nav.signIn'), onClick: () => useAuthStore.getState().setSignInOpen(true) }
  : undefined);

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
      action ||= pendingFailure.action;
      dropPendingFailure();
    }
    toastHandler?.(text, type, duration, action);
  }

  /**
   * For work whose requests keep quiet: what could not be done, and why, in one message.
   * @param {string} what "The comment could not be deleted"
   */
  showFailure(what, error) {
    toastHandler?.(`${what}: ${failureReason(error)}`, 'error', 6000, signInAgain(error));
  }

  /** A failure nobody else has told the user about by the time its callers have heard of it. */
  _reportFailure(error) {
    dropPendingFailure();
    const reason = failureReason(error);
    const action = signInAgain(error);
    pendingFailure = { reason, action, timer: setTimeout(() => { pendingFailure = null; toastHandler?.(reason, 'error', 6000, action); }, 60) };
  }

  /**
   * A new access token for the one the server no longer takes. One request for everybody who
   * waits, and one at a time over all tabs: each renewal uses up the cookie of the one before.
   * @throws With status 401 the user has to sign in again; anything else is worth another try later
   */
  renewToken(refused) {
    renewing ||= (async () => {
      const renew = async () => {
        const { user, accessToken, setUser } = useAuthStore.getState();
        if (accessToken !== refused) return accessToken;
        const stored = storedToken(user?.id);
        if (stored && stored !== refused) {
          setUser(user, stored);
          return stored;
        }
        const { accessToken: token, userId } = await this.refreshToken();
        // Somebody else has signed in in this browser. Their token would save this member's work to them.
        if (userId && user?.id && userId !== user.id) throw Object.assign(new Error('Another member is signed in'), { status: 401 });
        setUser(user, token);
        return token;
      };
      try {
        return await (globalThis.navigator?.locks ? navigator.locks.request('dawg-renew-token', renew) : renew());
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
      if (error.status === 401 && token && (endpoint === ENDPOINTS.AUTH.ME || !endpoint.startsWith('/auth/'))) {
        try {
          return await this._send(endpoint, method, rest, await this.renewToken(token), timeoutMs);
        } catch (again) {
          failure = again;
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
      const failure = limit?.aborted ? Object.assign(new Error('The server did not answer in time'), { code: 'TIMEOUT' }) : error;
      finishApiRequest(telemetry, { status: 'NET_ERR', error: failure?.message || 'Network error' });
      throw failure;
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

  // Auth endpoints. The forms tell what went wrong themselves; credentials carry the cookie of the session.
  async register(userData) {
    return this.request(ENDPOINTS.AUTH.REGISTER, {
      method: 'POST',
      body: JSON.stringify(userData),
      credentials: 'include',
      suppressToasts: true,
      timeoutMs: 30_000,
    });
  }

  async login(email, password) {
    return this.request(ENDPOINTS.AUTH.LOGIN, {
      method: 'POST',
      body: JSON.stringify({ email, password }),
      credentials: 'include',
      suppressToasts: true,
      timeoutMs: 30_000,
    });
  }

  async refreshToken() {
    return this.request(ENDPOINTS.AUTH.REFRESH, {
      method: 'POST',
      credentials: 'include',
      suppressToasts: true, // the request that needed it tells
      timeoutMs: 20_000,
    });
  }

  async logout() {
    return this.request(ENDPOINTS.AUTH.LOGOUT, {
      method: 'POST',
      credentials: 'include',
      suppressToasts: true,
      timeoutMs: 8_000,
    });
  }

  async getCurrentUser() {
    return this.request(ENDPOINTS.AUTH.ME, { suppressToasts: true, timeoutMs: 20_000 });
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
      suppressToasts: true,
      body: JSON.stringify(updates),
    });
  }

  async trackSystemAssetUsage(assetId, usageType, projectId) {
    return this.request(`/assets/system/${assetId}/usage`, {
      method: 'POST',
      body: JSON.stringify({ usageType, projectId }),
    });
  }

  // The upload window shows the failure itself
  async requestSystemAssetUpload(payload) {
    return this.request(`/assets/admin/system/assets/upload/request`, {
      method: 'POST',
      suppressToasts: true,
      body: JSON.stringify(payload),
    });
  }

  async completeSystemAssetUpload(payload) {
    return this.request(`/assets/admin/system/assets/upload/complete`, {
      method: 'POST',
      suppressToasts: true,
      body: JSON.stringify(payload),
    });
  }

  // ============================================
  // Media Panel API (Feed, Interactions, Notifications)
  // ============================================

  // The lists say themselves that they could not be loaded, and offer another try

  /**
   * Get feed projects
   */
  async getFeed(filters = {}) {
    const params = new URLSearchParams();
    if (filters.page) params.append('page', filters.page);
    if (filters.limit) params.append('limit', filters.limit);
    if (filters.sort) params.append('sort', filters.sort);
    if (filters.filter) params.append('filter', filters.filter);
    if (filters.search) params.append('search', filters.search);

    const queryString = params.toString();
    return this.request(`/feed${queryString ? `?${queryString}` : ''}`, {
      method: 'GET',
      suppressToasts: true,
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
      suppressToasts: true,
    });
  }

  /**
   * @param {boolean} liked What the member wants it to be, whatever it is on the server
   */
  async setLiked(projectId, liked) {
    return this.request(`/interactions/projects/${projectId}/like`, {
      method: 'POST',
      body: JSON.stringify({ liked }),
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
      suppressToasts: true,
    });
  }

  async updateComment(commentId, content) {
    return this.request(`/interactions/comments/${commentId}`, {
      method: 'PATCH',
      body: JSON.stringify({ content }),
    });
  }

  async deleteComment(commentId) {
    return this.request(`/interactions/comments/${commentId}`, { method: 'DELETE', suppressToasts: true, timeoutMs: 30_000 });
  }

  /**
   * The user's own activity: 'liked' | 'commented' | 'shared' | 'remixes' | 'playlisted' | 'collabs'
   */
  async getInteractions(kind, { page = 1, limit = 20 } = {}) {
    return this.request(`/interactions/${kind}?page=${page}&limit=${limit}`, { suppressToasts: true });
  }

  async reportProject(projectId, reason) {
    return this.request(`/interactions/projects/${projectId}/report`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  }

  // Playlists
  async getPlaylists(projectId) {
    return this.request(`/playlists${projectId ? `?projectId=${projectId}` : ''}`, { suppressToasts: true });
  }

  async createPlaylist(name) {
    return this.request('/playlists', { method: 'POST', body: JSON.stringify({ name }) });
  }

  async renamePlaylist(playlistId, name) {
    return this.request(`/playlists/${playlistId}`, { method: 'PATCH', body: JSON.stringify({ name }) });
  }

  async deletePlaylist(playlistId) {
    return this.request(`/playlists/${playlistId}`, { method: 'DELETE', suppressToasts: true, timeoutMs: 30_000 });
  }

  async setInPlaylist(playlistId, projectId, included) {
    return this.request(`/playlists/${playlistId}/projects/${projectId}`, { method: included ? 'PUT' : 'DELETE' });
  }

  /**
   * Remembers that the member passed the link on
   */
  async shareProject(projectId, platform = null) {
    return this.request(`/interactions/projects/${projectId}/share`, {
      method: 'POST',
      suppressToasts: true,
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
   * @param {boolean} following What the member wants it to be, whatever it is on the server
   */
  async setFollowing(userId, following) {
    return this.request(`/interactions/users/${userId}/follow`, {
      method: 'POST',
      body: JSON.stringify({ following }),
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
      suppressToasts: true,
    });
  }

  /**
   * Mark notification as read
   */
  async markNotificationAsRead(notificationId) {
    return this.request(`/notifications/${notificationId}/read`, {
      method: 'PUT',
      suppressToasts: true,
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
      suppressToasts: true,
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
    return this.request(`${ENDPOINTS.PRESETS.LIST}${queryString ? `?${queryString}` : ''}`, { suppressToasts: true });
  }

  async getMyDownloads(params = {}) {
    // Filter out undefined/null values
    const cleanParams = Object.fromEntries(
      Object.entries(params).filter(([, v]) => v != null)
    );
    const queryString = new URLSearchParams(cleanParams).toString();
    return this.request(`${ENDPOINTS.PRESETS.MY_DOWNLOADS}${queryString ? `?${queryString}` : ''}`, { suppressToasts: true });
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

  // These windows show the wait and the failure themselves
  async uploadPreset(presetData) {
    return this.request(ENDPOINTS.PRESETS.CREATE, {
      method: 'POST',
      suppressToasts: true,
      timeoutMs: 60_000,
      body: JSON.stringify(presetData),
    });
  }

  async deletePreset(presetId) {
    return this.request(ENDPOINTS.PRESETS.DELETE(presetId), {
      method: 'DELETE',
      suppressToasts: true,
      timeoutMs: 30_000,
    });
  }

  // Admin endpoints
  /** Many presets in one request. @returns {Promise<{ done: string[], failed: { id: string, code: string }[] }>} */
  async deletePresets(ids) {
    return this.request('/presets/admin/delete', { method: 'POST', body: JSON.stringify({ ids }), suppressToasts: true, timeoutMs: 30_000 });
  }

  async updateSystemAsset(assetId, updates) {
    return this.request(`/admin/system/assets/${assetId}`, {
      method: 'PUT',
      suppressToasts: true,
      body: JSON.stringify(updates),
    });
  }

  async deleteSystemAsset(assetId) {
    return this.request(`/admin/system/assets/${assetId}`, {
      method: 'DELETE',
      suppressToasts: true,
      timeoutMs: 30_000,
    });
  }

  async createSystemPack(packData) {
    return this.request(`/assets/admin/system/packs`, {
      method: 'POST',
      suppressToasts: true,
      body: JSON.stringify(packData),
    });
  }

  async updateSystemPack(packId, updates) {
    return this.request(`/assets/admin/system/packs/${packId}`, {
      method: 'PUT',
      suppressToasts: true,
      body: JSON.stringify(updates),
    });
  }

  /** Many packs in one request. @returns {Promise<{ done: string[], failed: { id: string, code: string }[] }>} */
  async deleteSystemPacks(ids) {
    return this.request('/assets/admin/system/packs/delete', { method: 'POST', body: JSON.stringify({ ids }), suppressToasts: true, timeoutMs: 30_000 });
  }

  // Co-Producer endpoints
  async getCoProducerSuggestions(context) {
    return this.request(ENDPOINTS.CO_PRODUCER.SUGGESTIONS, {
      method: 'POST',
      body: JSON.stringify(context),
    });
  }

  /** @param {object} context What is known about the song: bpm, key, energy */
  async generateCoProducerVariation(prompt, context = {}, options = {}) {
    return this.request(ENDPOINTS.CO_PRODUCER.GENERATE, {
      method: 'POST',
      body: JSON.stringify({ prompt, context, options }),
    });
  }
}

export const apiClient = new ApiClient();
