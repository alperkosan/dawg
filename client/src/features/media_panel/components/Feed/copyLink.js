import { apiClient } from '@/services/api.js';

/** The address that opens a song in the studio, on the clipboard. Tells how it went. */
export async function copyLink(projectId, t) {
  try {
    await navigator.clipboard.writeText(`${window.location.origin}/daw?project=${projectId}`);
    apiClient.showToast(t('media.linkCopied'), 'success');
    return true;
  } catch {
    apiClient.showToast(t('media.linkFailed'), 'error');
    return false;
  }
}
