/**
 * Request / response helpers shared by the routes
 */

import path from 'path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CHUNK_SIZE } from '../services/chunkedUpload.js';
import { BadRequestError } from './errors.js';

/** Query-string boolean. z.coerce.boolean() turns the text "false" into true. */
export const queryBoolean = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

export interface UploadedFile {
  buffer: Buffer;
  filename: string;
  mimetype: string;
}

/**
 * Reads a form with one file. api/index.ts (Vercel) parses the form itself and
 * passes it on as JSON; a normal server gets the multipart stream.
 */
export async function readUpload(
  request: FastifyRequest
): Promise<{ fields: Record<string, string>; file: UploadedFile | null }> {
  const fields: Record<string, string> = {};
  let file: UploadedFile | null = null;

  if (request.isMultipart()) {
    for await (const part of request.parts()) {
      if (part.type === 'file') {
        file = { buffer: await part.toBuffer(), filename: part.filename, mimetype: part.mimetype };
      } else {
        fields[part.fieldname] = String(part.value);
      }
    }
    return { fields, file };
  }

  const body = request.body as {
    fields?: Record<string, string>;
    files?: Record<string, { bufferBase64?: string; filename?: string; mimetype?: string }>;
  } | null;
  if (!body?.fields || !body.files) throw new BadRequestError('A multipart form is expected');

  const sent = Object.values(body.files)[0];
  if (typeof sent?.bufferBase64 === 'string') {
    file = {
      buffer: Buffer.from(sent.bufferBase64, 'base64'),
      filename: sent.filename || 'unknown',
      mimetype: sent.mimetype || 'application/octet-stream',
    };
  }
  return { fields: { ...body.fields }, file };
}

/** Lets the routes of this plugin receive raw file pieces as a Buffer. */
export function acceptChunks(server: FastifyInstance) {
  server.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: CHUNK_SIZE },
    (_request, body, done) => done(null, body)
  );
}

/** Sends audio with Range support, so players can seek. */
export function sendAudio(
  request: FastifyRequest,
  reply: FastifyReply,
  buffer: Buffer,
  mimeType: string,
  cacheControl: string
) {
  const size = buffer.length;
  reply.header('Content-Type', mimeType).header('Accept-Ranges', 'bytes').header('Cache-Control', cacheControl);

  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range || '');
  if (!range || (!range[1] && !range[2])) return reply.send(buffer);

  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start >= size || start > end) {
    return reply.code(416).header('Content-Range', `bytes */${size}`).send();
  }
  return reply.code(206).header('Content-Range', `bytes ${start}-${end}/${size}`).send(buffer.subarray(start, end + 1));
}

const AUDIO_TYPES: Record<string, string> = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
};

/** The file ending is more reliable here than what the browser claimed at upload. */
export function audioMimeType(filename: string, fallback?: string | null): string {
  const known = AUDIO_TYPES[path.extname(filename || '').toLowerCase()];
  return known || (fallback?.startsWith('audio/') ? fallback : 'audio/wav');
}
