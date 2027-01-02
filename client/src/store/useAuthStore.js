/**
 * Authentication Store
 * Manages user authentication state
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const useAuthStore = create(
  persist(
    (set) => ({
      // User state
      user: null,
      accessToken: null,
      isAuthenticated: false,
      isGuest: true,

      // The sign-in window of the page that is open (NavigationHeader shows it)
      signInOpen: false,

      // Actions
      setUser: (user, accessToken) => {
        set({
          user,
          accessToken,
          isAuthenticated: !!user,
          isGuest: !user,
        });
      },

      setGuest: () => {
        set({
          user: null,
          accessToken: null,
          isAuthenticated: false,
          isGuest: true,
        });
      },

      setSignInOpen: (signInOpen) => set({ signInOpen }),

      logout: () => {
        set({
          user: null,
          accessToken: null,
          isAuthenticated: false,
          isGuest: true,
        });
        // Clear localStorage
        localStorage.removeItem('dawg-auth-storage');
      },
    }),
    {
      name: 'dawg-auth-storage',
      partialize: (state) => ({
        user: state.user,
        accessToken: state.accessToken,
        isAuthenticated: state.isAuthenticated,
        isGuest: state.isGuest,
      }),
    }
  )
);

/** For what only members can do: true for a member, and a visitor gets the sign-in window. */
export function askMember() {
  const { user, setSignInOpen } = useAuthStore.getState();
  if (!user) setSignInOpen(true);
  return Boolean(user);
}
