/**
 * Authentication Service
 * Handles authentication logic
 */

import { savesDone } from '../lib/project/pendingSaves.js';
import { apiClient } from './api.js';
import { useAuthStore } from '../store/useAuthStore.js';

let pendingCheckAuthPromise = null;

export const authService = {
  /**
   * Register new user
   */
  async register(userData) {
    const { setLoading, setError, setUser } = useAuthStore.getState();

    try {
      setLoading(true);
      setError(null);

      const response = await apiClient.register(userData);

      setUser(response.user, response.accessToken);

      return response;
    } catch (error) {
      setError(error.message);
      throw error;
    } finally {
      setLoading(false);
    }
  },

  /**
   * Login user
   */
  async login(email, password) {
    const { setLoading, setError, setUser } = useAuthStore.getState();

    try {
      setLoading(true);
      setError(null);

      const response = await apiClient.login(email, password);

      setUser(response.user, response.accessToken);

      return response;
    } catch (error) {
      setError(error.message);
      throw error;
    } finally {
      setLoading(false);
    }
  },

  /**
   * Logout user
   */
  async logout() {
    const { logout } = useAuthStore.getState();

    try {
      await savesDone();
      await apiClient.logout();
    } catch (error) {
      console.error('Logout error:', error);
    } finally {
      logout();
      // Force reload to clear all states (AudioEngine, Stores, etc.)
      window.location.href = '/auth';
    }
  },

  /**
   * Check if user is authenticated (deduplicated against React StrictMode double-mounts
   * and resilient to transient 429 rate-limit / network errors so valid sessions are never wiped).
   */
  async checkAuth() {
    if (pendingCheckAuthPromise) {
      return pendingCheckAuthPromise;
    }

    pendingCheckAuthPromise = (async () => {
      const state = useAuthStore.getState();
      const { accessToken, user, setUser, setGuest } = state;

      if (!accessToken) {
        setGuest();
        return false;
      }

      try {
        const response = await apiClient.getCurrentUser();
        setUser(response.user, accessToken);
        return true;
      } catch (error) {
        const status = error?.status;
        const msg = String(error?.message || '');
        const isTransient =
          status === 429 ||
          (status >= 500 && status < 600) ||
          /rate limit|too many requests|failed to fetch|err_connection_refused/i.test(msg);

        // Do NOT hammer /auth/refresh or wipe the user's session on transient 429 / 5xx / offline errors!
        if (isTransient) {
          console.warn('⚠️ Auth check skipped due to transient error (preserving existing session):', msg);
          return Boolean(user && accessToken);
        }

        // Genuine 401/403 -> attempt single token refresh
        try {
          const refreshResponse = await apiClient.refreshToken();
          if (refreshResponse.accessToken) {
            setUser(refreshResponse.user || user, refreshResponse.accessToken);
            return true;
          }
        } catch (refreshError) {
          const refreshStatus = refreshError?.status;
          const refreshMsg = String(refreshError?.message || '');
          if (refreshStatus === 429 || /rate limit|too many requests/i.test(refreshMsg)) {
            console.warn('⚠️ Token refresh rate-limited; preserving existing session.');
            return Boolean(user && accessToken);
          }
          if (!refreshMsg.includes('Unauthorized') &&
            !refreshMsg.includes('Bad Request') &&
            !refreshMsg.includes('Body cannot be empty')) {
            console.warn('Token refresh failed:', refreshError);
          }
        }

        // Only clear session when token is genuinely invalid/revoked
        setGuest();
        return false;
      }
    })().finally(() => {
      pendingCheckAuthPromise = null;
    });

    return pendingCheckAuthPromise;
  },

  /**
   * Continue as guest
   */
  continueAsGuest() {
    const { setGuest } = useAuthStore.getState();
    setGuest();
  },
};

