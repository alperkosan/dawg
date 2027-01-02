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
    const response = await apiClient.register(userData);
    useAuthStore.getState().setUser(response.user, response.accessToken);
    return response;
  },

  /**
   * Login user
   */
  async login(email, password) {
    const response = await apiClient.login(email, password);
    useAuthStore.getState().setUser(response.user, response.accessToken);
    return response;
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
   * Is the member of the last visit still signed in? An access token that has run out is renewed by the
   * request itself. Only a clear no of the server signs out: a server that is busy or away says nothing.
   */
  async checkAuth() {
    pendingCheckAuthPromise ||= (async () => {
      const { accessToken, setGuest } = useAuthStore.getState();
      if (!accessToken) {
        setGuest();
        return false;
      }
      try {
        const { user } = await apiClient.getCurrentUser();
        const { accessToken: token, setUser } = useAuthStore.getState(); // may be a new one by now
        setUser(user, token);
        return true;
      } catch (error) {
        if (error.status === 401) {
          setGuest();
          return false;
        }
        console.warn('Sign-in could not be checked, going on with the last one:', error.message);
        return Boolean(useAuthStore.getState().user);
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

