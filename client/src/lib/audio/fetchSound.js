/**
 * fetch() for sound files. The user's own uploads are behind the sign-in, so those
 * requests carry it; it is only ever sent to our own server.
 */
export async function fetchSound(url, options = {}) {
  if (!String(url).includes('/api/assets/')) return fetch(url, options);

  const [{ useAuthStore }, { apiClient }] = await Promise.all([import('@/store/useAuthStore.js'), import('@/services/api.js')]);
  const token = useAuthStore.getState().accessToken;
  const here = window.location.href;
  const { origin } = new URL(url, here);
  const isOurs = origin === window.location.origin || origin === new URL(apiClient.baseURL, here).origin;
  if (!token || !isOurs) return fetch(url, options);
  return fetch(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${token}` } });
}
