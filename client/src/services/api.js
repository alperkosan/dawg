/**
 * API Client
 * Handles all API requests to backend
 * ✅ Integrated with toast notification system for automatic success/error messages
 */

import { useAuthStore } from '../store/useAuthStore.js';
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

const LARGE_PROJECT = 4 * 1000 * 1000; // bytes; the server takes 4.5 MB in one request

// ✅ Toast notification handler (will be set by App.jsx)
let toastHandler = null;

export function setToastHandler(handler) {
  toastHandler = handler;
}

class ApiClient {
  constructor() {
    this.baseURL = API_BASE_URL;
    this.suppressToasts = false; // Can be set to true to suppress toasts for specific requests
  }

  getToken() {
    return useAuthStore.getState().accessToken;
  }

  /**
   * Show toast notification (if handler is available)
   */
  _showToast(message, type, duration) {
    if (toastHandler && !this.suppressToasts) {
      toastHandler(message, type, duration);
    }
  }

  /**
   * Public method to show toast notification
   */
  showToast(message, type = 'info', duration = 4000) {
    if (toastHandler) {
      toastHandler(message, type, duration);
    }
  }

  request(endpoint, options = {}) {
    const url = `${this.baseURL}${endpoint}`;
    const method = (options.method || 'GET').toUpperCase();
    const token = this.getToken();
    const suppressToasts = options.suppressToasts || false;

    // Smart 429 Circuit Breaker: skip passive background GETs while rate-limit cooldown is active
    const cooldownMs = getRateLimitCooldownMs();
    const isPassiveBackgroundGet = method === 'GET' && suppressToasts;
    if (cooldownMs > 0 && isPassiveBackgroundGet) {
      const reason = `Rate-limit cooldown active (${Math.ceil(cooldownMs / 1000)}s left)`;
      logSkippedRequest(method, endpoint, reason);
      const err = new Error(reason);
      err.status = 429;
      err.skipped = true;
      return Promise.reject(err);
    }

    const telemetryHandle = startApiRequest(method, endpoint);

    // Don't set Content-Type if body is not provided (e.g., refresh token endpoint)
    // Also don't set Content-Type for FormData (multipart/form-data)
    const hasBody = options.body !== undefined;
    const isFormData = options.body instanceof FormData;

    const config = {
      ...options,
      headers: {
        ...(hasBody && !isFormData && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...options.headers,
      },
    };

    // Remove suppressToasts from options before passing to fetch
    delete config.suppressToasts;

    return fetch(url, config)
      .then(async (response) => {
        // ✅ FIX: Handle 413 and other status codes before JSON parsing
        if (response.status === 413) {
          const errorMessage = 'File too large. Maximum file size is 4.5MB for direct upload.';
          finishApiRequest(telemetryHandle, { status: 413, headers: response.headers, error: errorMessage });
          if (!suppressToasts) {
            this._showToast(errorMessage, 'error', 6000);
          }
          const err = new Error(errorMessage);
          err.status = 413;
          throw err;
        }

        const data = await response.json().catch(() => ({}));

        // Handle errors
        if (!response.ok) {
          // ✅ FIX: Better error message extraction with validation details
          let errorMessage = data.error?.message || data.message || `Request failed: ${response.statusText}`;

          // ✅ FIX: Include validation error details if available
          if (data.error?.details && Array.isArray(data.error.details)) {
            const details = data.error.details.map(d => d.message || `${d.path}: ${d.message || 'Invalid'}`).join(', ');
            if (details) {
              errorMessage = `${errorMessage} (${details})`;
            }
          } else if (data.error?.details && typeof data.error.details === 'object') {
            // Handle single detail object
            const detail = data.error.details;
            if (detail.message) {
              errorMessage = `${errorMessage}: ${detail.message}`;
            }
          }

          finishApiRequest(telemetryHandle, {
            status: response.status,
            headers: response.headers,
            error: errorMessage,
          });

          // ✅ Show error toast (unless suppressed)
          if (!suppressToasts) {
            this._showToast(errorMessage, 'error', 6000);
          }

          const httpError = new Error(errorMessage);
          httpError.status = response.status;
          httpError.code = data.error?.code || data.code;
          throw httpError;
        }

        finishApiRequest(telemetryHandle, {
          status: response.status,
          headers: response.headers,
        });

        // ✅ Show success toast for POST/PUT/DELETE operations (unless suppressed)
        // Only show if backend explicitly returns a message or success field
        if (!suppressToasts && !options.quietSuccess && ['POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) {
          // Check if response has a success message from backend
          if (data.message) {
            this._showToast(data.message, 'success', 3000);
          }
          // If no message, don't show toast (silent success)
        }

        return data;
      })
      .catch((error) => {
        // Leaving a room or changing projects intentionally cancels in-flight reads.
        if (config.signal?.aborted && error?.name === 'AbortError') {
          finishApiRequest(telemetryHandle, { status: 'CANCELLED' });
          throw error;
        }
        if (telemetryHandle?.entry?.status === 'PENDING') {
          finishApiRequest(telemetryHandle, {
            status: error?.status || 'NET_ERR',
            error: error?.message || 'Network error',
          });
        }
        // Only log non-network errors to avoid console spam
        if (!error.message?.includes('Failed to fetch') && !error.message?.includes('ERR_CONNECTION_REFUSED')) {
          console.error('API request failed:', error);
        }

        // ✅ Show error toast for network errors (unless suppressed)
        if (!suppressToasts && (error.message?.includes('Failed to fetch') || error.message?.includes('ERR_CONNECTION_REFUSED'))) {
          this._showToast('Connection error. Please check if the server is running.', 'error', 5000);
        }

        throw error;
      });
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
  async getProjects(params = {}) {
    const queryString = new URLSearchParams(params).toString();
    return this.request(`${ENDPOINTS.PROJECTS.LIST}?${queryString}`);
  }

  async getProject(id, options) {
    return this.request(ENDPOINTS.PROJECTS.GET(id), options);
  }

  async createProject(projectData) {
    return this.request(ENDPOINTS.PROJECTS.CREATE, {
      method: 'POST',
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

  async deleteProject(id, options) {
    return this.request(`/projects/${id}`, {
      ...options,
      method: 'DELETE',
    });
  }

  // Assets endpoints
  async getStorageQuota() {
    return this.request('/assets/quota', {
      method: 'GET',
    });
  }

  async listAssets(params = {}) {
    const queryString = new URLSearchParams(params).toString();
    return this.request(`/assets?${queryString}`, {
      method: 'GET',
    });
  }

  // The library reports on uploads itself, file by file
  async requestUpload(fileData) {
    return this.request('/assets/upload/request', {
      method: 'POST',
      suppressToasts: true,
      body: JSON.stringify(fileData),
    });
  }

  async completeUpload(assetId) {
    return this.request(`/assets/upload/complete/${assetId}`, {
      method: 'POST',
      suppressToasts: true,
    });
  }

  /** Takes back an upload that broke off. */
  async cancelUpload(assetId) {
    return this.request(`/assets/${assetId}`, {
      method: 'DELETE',
      suppressToasts: true,
    });
  }

  /** The member's projects that use a sound. */
  async getAssetUsage(assetId) {
    return this.request(`/assets/${assetId}/usage`, {
      method: 'GET',
    });
  }

  async deleteAsset(assetId) {
    return this.request(`/assets/${assetId}`, {
      method: 'DELETE',
    });
  }

  async renameAsset(assetId, newName) {
    return this.request(`/assets/${assetId}/rename`, {
      method: 'PATCH',
      body: JSON.stringify({ newName }),
    });
  }

  async moveAsset(assetId, folderPath, parentFolderId) {
    return this.request(`/assets/${assetId}/move`, {
      method: 'PATCH',
      body: JSON.stringify({ folderPath, parentFolderId }),
    });
  }

  async createFolder(name, parentFolderId) {
    return this.request('/assets/folders', {
      method: 'POST',
      body: JSON.stringify({ name, parentFolderId }),
    });
  }

  async listFolders(parentFolderId) {
    const queryString = parentFolderId ? `?parentFolderId=${parentFolderId}` : '';
    return this.request(`/assets/folders${queryString}`, {
      method: 'GET',
    });
  }

  async deleteFolder(folderId) {
    return this.request(`/assets/folders/${folderId}`, {
      method: 'DELETE',
    });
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
