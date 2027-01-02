/**
 * Large uploads in pieces.
 *
 * A serverless request body may not exceed 4.5 MB, so the client sends a file in
 * CHUNK_SIZE pieces. The pieces wait in storage (requests may hit different
 * instances) and are joined when the upload is completed. This replaces handing
 * the CDN storage key to the browser.
 */

import { storageService } from './storage.js';
import { BadRequestError } from '../utils/errors.js';

export const CHUNK_SIZE = 4 * 1024 * 1024;
export const MAX_UPLOAD_SIZE = 200 * 1024 * 1024;
export const MAX_PREVIEW_SIZE = 100 * 1024 * 1024;
export const MAX_PROJECT_SIZE = 64 * 1024 * 1024;

const partKey = (uploadId: string, index: number) => `upload-parts/${uploadId}/${index}`;
export const chunkCount = (size: number) => Math.max(1, Math.ceil(size / CHUNK_SIZE));

/** Runs count jobs, a few at a time. */
export async function inBatches<T>(count: number, run: (index: number) => Promise<T>, batch = 6): Promise<T[]> {
  const results: T[] = [];
  for (let start = 0; start < count; start += batch) {
    const indexes = Array.from({ length: Math.min(batch, count - start) }, (_, i) => start + i);
    results.push(...(await Promise.all(indexes.map(run))));
  }
  return results;
}

export function checkedChunk(indexParam: string, totalSize: number, body: unknown): { index: number; chunk: Buffer } {
  const index = Number(indexParam);
  if (!Number.isInteger(index) || index < 0 || index >= chunkCount(totalSize)) {
    throw new BadRequestError('Invalid chunk index');
  }
  if (!Buffer.isBuffer(body) || body.length === 0 || body.length > CHUNK_SIZE) {
    throw new BadRequestError('Invalid chunk');
  }
  return { index, chunk: body };
}

export async function saveChunk(uploadId: string, indexParam: string, totalSize: number, body: unknown): Promise<void> {
  const { index, chunk } = checkedChunk(indexParam, totalSize, body);
  await storageService.putFile(partKey(uploadId, index), chunk);
}

/** Where the pieces of an upload wait. */
export const partKeys = (uploadId: string, size: number) => Array.from({ length: chunkCount(size) }, (_, index) => partKey(uploadId, index));

async function discardChunks(uploadId: string, size: number): Promise<void> {
  const keys = partKeys(uploadId, size);
  await inBatches(keys.length, (index) => storageService.deleteFile(keys[index]));
}

/** Joins the pieces and checks the size. */
export async function joinChunks(uploadId: string, size: number): Promise<Buffer> {
  const parts = await inBatches(chunkCount(size), (index) => storageService.getFile(partKey(uploadId, index)));
  const file = Buffer.concat(parts);
  if (file.length !== size) {
    throw new BadRequestError(`Upload is incomplete: ${file.length} of ${size} bytes`);
  }
  return file;
}

/** Joins the pieces, checks the size and stores the file under storageKey. `check` may refuse it before that. */
export async function assembleChunks(
  uploadId: string,
  size: number,
  storageKey: string,
  check?: (file: Buffer) => void
): Promise<void> {
  const file = await joinChunks(uploadId, size);
  check?.(file);
  await storageService.putFile(storageKey, file);
  await discardChunks(uploadId, size);
}
