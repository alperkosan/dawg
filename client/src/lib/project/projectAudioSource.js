import { storageService } from '@/services/storage.js';

// A project may assign the same logical ID to a different file. A blob URL
// cannot be restored after a reload, so prefer its durable storage key.
export function audioSource(sample) {
  const url = sample?.url || sample?.metadata?.url;
  if (url && !url.startsWith('blob:')) return url;
  const key = sample?.storageKey || sample?.metadata?.storageKey;
  return key ? storageService.getCDNUrl(key, sample.assetId || sample.id) : null;
}

// Bare keys belong to local recordings and frozen WAVs. Never read a legacy
// download with no proven origin for a URL. Embedded files are already local.
export async function audioCacheKey(id, url) {
  if (!url) return id;
  if (url.startsWith('data:') || !globalThis.crypto?.subtle) return null;
  const bytes = new TextEncoder().encode(url);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return 'download:' + Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') + ':' + id;
}
