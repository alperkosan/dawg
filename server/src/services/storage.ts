/**
 * Storage service: one place that knows where files live.
 *
 * - Bunny CDN when CDN_PROVIDER=bunny and a storage key is set (production)
 * - the server/uploads folder otherwise (local development)
 *
 * The storage key never leaves the server. Files always go through it, see
 * services/chunkedUpload.ts for files above the serverless body limit.
 */

import { promises as fs } from 'fs';
import path from 'path';
import { config } from '../config/index.js';
import { NotFoundError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

export interface StorageResult {
  storageKey: string;
  storageUrl: string;
}

const UPLOADS_ROOT = path.resolve(process.cwd(), 'uploads');
const BUNNY_TIMEOUT_MS = 25_000;

const usesBunny = () =>
  config.cdn.provider === 'bunny' &&
  Boolean(config.cdn.bunny.storageZoneName && config.cdn.bunny.storageApiKey);

function localPath(storageKey: string): string {
  const resolved = path.resolve(UPLOADS_ROOT, storageKey);
  if (!resolved.startsWith(UPLOADS_ROOT + path.sep)) {
    throw new NotFoundError('File not found');
  }
  return resolved;
}

function bunnyRequest(method: 'GET' | 'PUT' | 'DELETE', storageKey: string, body?: Buffer): Promise<Response> {
  const { storageHost, storageZoneName, storageApiKey } = config.cdn.bunny;
  return fetch(`${storageHost}/${storageZoneName}/${storageKey}`, {
    method,
    headers: {
      AccessKey: storageApiKey,
      ...(body ? { 'Content-Type': 'application/octet-stream' } : {}),
    },
    body,
    signal: AbortSignal.timeout(BUNNY_TIMEOUT_MS),
  });
}

export const storageService = {
  async putFile(storageKey: string, buffer: Buffer): Promise<void> {
    if (usesBunny()) {
      const response = await bunnyRequest('PUT', storageKey, buffer);
      // No silent fallback to disk here: on serverless that would lose the file.
      if (!response.ok) throw new Error(`Bunny CDN upload failed: ${response.status}`);
      return;
    }
    const target = localPath(storageKey);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, buffer);
  },

  async getFile(storageKey: string): Promise<Buffer> {
    if (usesBunny()) {
      const response = await bunnyRequest('GET', storageKey);
      if (!response.ok) throw new NotFoundError('File not found');
      return Buffer.from(await response.arrayBuffer());
    }
    try {
      return await fs.readFile(localPath(storageKey));
    } catch {
      throw new NotFoundError('File not found');
    }
  },

  /** Throws when the storage cannot say, so nobody mistakes an outage for a missing file. */
  async hasFile(storageKey: string): Promise<boolean> {
    if (usesBunny()) {
      const response = await bunnyRequest('GET', storageKey);
      await response.body?.cancel();
      if (!response.ok && response.status !== 404) throw new Error(`Bunny CDN answered ${response.status}`);
      return response.ok;
    }
    return fs.access(localPath(storageKey)).then(() => true, () => false);
  },

  /** Never throws: a leftover file must not block deleting its record. */
  async deleteFile(storageKey: string): Promise<void> {
    try {
      if (usesBunny()) {
        const response = await bunnyRequest('DELETE', storageKey);
        if (!response.ok && response.status !== 404) {
          logger.warn({ storageKey, status: response.status }, 'Bunny CDN delete failed');
        }
        return;
      }
      const target = localPath(storageKey);
      await fs.rm(target, { force: true });
      await fs.rmdir(path.dirname(target)).catch(() => {}); // stays while other files are in it
    } catch (error) {
      logger.warn({ err: error, storageKey }, 'File could not be deleted');
    }
  },

  async uploadFile(
    userId: string,
    assetId: string,
    filename: string,
    buffer: Buffer,
    isSystemAsset: boolean = false,
    categorySlug?: string,
    packSlug?: string,
    providedStorageKey?: string
  ): Promise<StorageResult> {
    const storedName = `${assetId}${path.extname(filename) || '.wav'}`;
    const storageKey =
      providedStorageKey ||
      (isSystemAsset
        ? `system-assets/${categorySlug || 'uncategorized'}/${packSlug || 'default'}/${assetId}/${storedName}`
        : `user-assets/${userId}/${new Date().toISOString().slice(0, 7)}/${assetId}/${storedName}`);

    await this.putFile(storageKey, buffer);
    return { storageKey, storageUrl: this.getCDNUrl(storageKey) };
  },

  /** Public address of a stored file. Every key ends in "{id}/{file}". */
  getCDNUrl(storageKey: string): string {
    const pullZone = config.cdn.bunny.pullZoneUrl.replace(/\s+/g, '').replace(/\/+$/, '').replace(/\/n$/, '');
    if (config.cdn.provider === 'bunny' && pullZone) {
      return `${pullZone}/${storageKey.replace(/^\/+/, '')}`;
    }

    const parts = storageKey.split('/');
    const id = parts[parts.length - 2];
    if (storageKey.startsWith('system-assets/')) return `/api/assets/system/${id}/file`;
    if (storageKey.startsWith('project-previews/')) return `/api/projects/${id}/preview-audio`;
    return `/api/assets/${id}/file`;
  },
};
