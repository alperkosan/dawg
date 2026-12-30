/**
 * Vercel Serverless Function Entry Point
 * Wraps Fastify server for Vercel deployment
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { FastifyInstance } from 'fastify';
import formidable from 'formidable';
import { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';

// ✅ FIX: Disable Vercel's bodyParser for multipart requests
// This allows Fastify's multipart plugin to handle the raw stream
export const vercelConfig = {
  api: {
    bodyParser: false, // Disable bodyParser to allow Fastify to handle multipart
  },
};
// ✅ FIX: nodenext moduleResolution için .js uzantısı kullan (TypeScript'te .ts, runtime'da .js)
// ✅ FIX: Renamed to avoid conflict with exported config
import { logger } from '../server/src/utils/logger.js';
import { buildApp } from '../server/src/app.js';

// One app per instance. The promise is shared, so requests that arrive during a
// cold start wait for the same startup instead of each starting their own.
let app: Promise<FastifyInstance> | null = null;

function getApp(): Promise<FastifyInstance> {
  if (!app) {
    app = buildApp({ logger: false, disableRequestLogging: true }).then(async (server) => {
      await server.ready();
      return server;
    });
    app.catch(() => {
      app = null; // try again on the next request
    });
  }
  return app;
}

function visitorAddress(req: VercelRequest): string {
  const header = req.headers['x-real-ip'] || req.headers['x-forwarded-for'];
  const value = Array.isArray(header) ? header[0] : header;
  return value?.split(',')[0].trim() || '127.0.0.1';
}

// Vercel serverless function handler
export default async function handler(req: VercelRequest, res: VercelResponse) {
  // ✅ FIX: Set timeout to prevent hanging requests
  const timeout = setTimeout(() => {
    if (!res.headersSent) {
      console.error('❌ Request timeout after 25 seconds');
      res.status(504).json({
        error: {
          message: 'Request timeout',
          code: 'TIMEOUT',
        },
      });
    }
  }, 25000); // 25 seconds (Vercel max is 30s, leave 5s buffer)

  try {
    // ✅ DEBUG: Log incoming request (always log, not just in dev)
    console.log('🔵 Vercel request received:', {
      method: req.method,
      url: req.url,
      headers: Object.keys(req.headers),
      hasBody: !!req.body,
      bodyType: typeof req.body,
      query: req.query,
    });

    // ✅ FIX: Safe logger call (logger might be disabled in Vercel)
    try {
      if (logger && typeof logger.info === 'function') {
        logger.info('Vercel request received:', {
          method: req.method,
          url: req.url,
        });
      }
    } catch (loggerError) {
      // Ignore logger errors
      console.warn('Logger error (ignored):', loggerError);
    }

    const server = await getApp();

    // ✅ FIX: Vercel rewrite sonrası URL'yi doğru al
    // Vercel'de rewrite kullanırken, req.url orijinal path'i içerir
    // Örnek: /api/auth/login isteği -> req.url = '/api/auth/login' (orijinal path korunur)
    let url = req.url || '/';

    // ✅ FIX: Vercel rewrite sonrası req.url zaten doğru path'i içerir
    // Ama bazen query string ile geliyor, onu temizle
    if (url.includes('?')) {
      url = url.split('?')[0];
    }

    // ✅ FIX: URL'yi normalize et (başında / olmalı)
    if (!url.startsWith('/')) {
      url = '/' + url;
    }

    // ✅ FIX: Parse request body correctly
    // ⚠️ CRITICAL: For multipart/form-data, we MUST NOT parse the body
    // Fastify's multipart plugin needs the raw request stream
    const contentType = req.headers['content-type'] || '';
    const isMultipart = contentType.includes('multipart/form-data');

    let payload: any = req.body;
    let injectPayload: any = undefined; // ✅ FIX: Declare injectPayload variable

    if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
      // ✅ FIX: Check content-length for 413 errors (Vercel limit: 4.5MB for raw request)
      // Note: With base64 encoding, a 3.5MB file becomes ~4.7MB, so we allow up to 5MB
      // Vercel's actual limit is 4.5MB, but we'll let it fail at Vercel level if needed
      const contentLength = req.headers['content-length'];
      if (contentLength && parseInt(contentLength) > 5 * 1024 * 1024) {
        console.error('❌ Request body too large:', contentLength, 'bytes');
        return res.status(413).json({
          error: {
            message: 'File too large. Maximum file size is ~3.5MB for direct upload (4.5MB limit with base64 encoding). For larger files, please use a different method.',
            code: 'FILE_TOO_LARGE',
            maxSize: '~3.5MB (raw)',
            receivedSize: `${(parseInt(contentLength) / 1024 / 1024).toFixed(2)}MB`,
          },
        });
      }

      // ✅ FIX: For multipart/form-data, parse with busboy and pass to Fastify
      if (isMultipart) {
        // ✅ FIX: Safe logger call
        try {
          if (logger && typeof logger.info === 'function') {
            logger.info('📦 Multipart request detected - parsing with busboy');
          }
        } catch (loggerError) {
          // Ignore logger errors
        }

        // ✅ FIX: Parse multipart data with formidable
        // Formidable works better with Vercel's request object
        const parsedData: { fields: Record<string, string>; files: Record<string, { buffer: Buffer; filename: string; mimetype: string }> } = {
          fields: {},
          files: {},
        };

        try {
          console.log(`📦 [MULTIPART] Starting formidable parsing...`);

          // Use formidable to parse multipart form data
          // ✅ FIX: Use /tmp directory for temp files in Vercel
          const form = formidable({
            maxFileSize: 1073741824, // 1GB
            keepExtensions: false,
            multiples: false,
            uploadDir: '/tmp', // Vercel's writable directory
          });

          // Parse the request
          const [fields, files] = await form.parse(req as any);

          // Keep the first value, including an explicit empty string. Absent fields stay absent.
          for (const [key, value] of Object.entries(fields)) {
            const first = Array.isArray(value) ? value[0] : value;
            if (typeof first === 'string') parsedData.fields[key] = first;
          }

          // Convert files to buffers
          for (const [key, fileArray] of Object.entries(files)) {
            const file = Array.isArray(fileArray) ? fileArray[0] : fileArray;
            if (file) {
              // Read file buffer
              const fs = await import('fs/promises');
              const buffer = await fs.readFile(file.filepath);

              parsedData.files[key] = {
                buffer: buffer,
                filename: file.originalFilename || 'unknown',
                mimetype: file.mimetype || 'application/octet-stream',
              };

              console.log(`📁 [MULTIPART] File: ${key} = ${parsedData.files[key].filename}, size: ${buffer.length} bytes`);

              // Clean up temp file
              try {
                await fs.unlink(file.filepath);
              } catch (unlinkError) {
                // Ignore cleanup errors
                console.warn(`⚠️ [MULTIPART] Failed to cleanup temp file: ${file.filepath}`);
              }
            }
          }

          console.log(`✅ [MULTIPART] Parsing completed. Fields: ${Object.keys(parsedData.fields).length}, Files: ${Object.keys(parsedData.files).length}`);

          // ✅ FIX: Store parsed data for route handler
          // Convert Buffer to base64 for JSON serialization (server.inject() uses JSON.stringify)
          const serializableData = {
            fields: parsedData.fields,
            files: {} as Record<string, { bufferBase64: string; filename: string; mimetype: string }>,
          };

          for (const [key, fileInfo] of Object.entries(parsedData.files)) {
            serializableData.files[key] = {
              bufferBase64: fileInfo.buffer.toString('base64'),
              filename: fileInfo.filename,
              mimetype: fileInfo.mimetype,
            };
          }

          payload = serializableData; // Pass as payload so route can access it
          console.log(`✅ [MULTIPART] Parsed data ready (serialized). Fields: ${Object.keys(parsedData.fields).length}, Files: ${Object.keys(parsedData.files).length}`);

        } catch (multipartError: any) {
          console.error(`❌ [MULTIPART] Error parsing multipart: ${multipartError.message}`);
          console.error(`❌ [MULTIPART] Error stack: ${multipartError.stack}`);
          throw multipartError;
        }
      } else {
        // For non-multipart requests, parse JSON if needed
        if (typeof payload === 'string' && payload.length > 0) {
          try {
            payload = JSON.parse(payload);
          } catch (e) {
            // If parsing fails, use as is
            // ✅ FIX: Safe logger call
            try {
              if (logger && typeof logger.warn === 'function') {
                logger.warn('Failed to parse body as JSON, using as string:', e);
              }
            } catch (loggerError) {
              // Ignore logger errors
            }
          }
        }
      }
    }

    console.log('🟢 Processing request:', {
      method: req.method,
      url: url,
    });

    // ✅ FIX: Safe logger call
    try {
      if (logger && typeof logger.info === 'function') {
        logger.info('Processing request:', {
          method: req.method,
          url: url,
        });
      }
    } catch (loggerError) {
      // Ignore logger errors
    }

    // ✅ FIX: For multipart requests, we've already parsed them with formidable
    // Pass the parsed data as payload so route handler can access it
    if (isMultipart) {
      console.log('📦 Multipart request detected - using pre-parsed data');
      // ✅ FIX: Safe logger call
      try {
        if (logger && typeof logger.info === 'function') {
          logger.info('📦 Multipart request - using pre-parsed data from formidable');
        }
      } catch (loggerError) {
        // Ignore logger errors
      }

      // ✅ FIX: payload already contains parsed data from formidable
      // Pass it to inject() so route handler can access it via request.body
      injectPayload = payload;
    }

    // ✅ FIX: Set injectPayload for all requests (if not already set)
    if (injectPayload === undefined) {
      injectPayload = payload;
    }

    // ✅ FIX: Set injectPayload for all requests
    if (injectPayload === undefined && payload !== undefined) {
      injectPayload = payload;
    }

    // ✅ FIX: For multipart requests, change Content-Type to application/json
    // This prevents Fastify's multipart plugin from trying to parse it as a stream
    // We've already parsed it with formidable, so we pass it as JSON
    const injectHeaders = { ...req.headers } as Record<string, string>;
    // The body was parsed and is written again, so its old length no longer holds
    delete injectHeaders['content-length'];
    delete injectHeaders['transfer-encoding'];
    if (isMultipart && injectPayload) {
      // Change Content-Type to application/json so Fastify doesn't try to parse as multipart
      injectHeaders['content-type'] = 'application/json';
      console.log(`📦 [MULTIPART] Changed Content-Type to application/json for inject()`);
    }

    // Use Fastify's inject method for serverless
    const response = await server.inject({
      method: (req.method || 'GET') as any, // ✅ FIX: Type assertion for HTTPMethods
      url: url,
      headers: injectHeaders,
      query: req.query as Record<string, string>,
      payload: injectPayload,
      // The real visitor, as set by Vercel. Without it everyone shares one rate limit.
      remoteAddress: visitorAddress(req),
    });

    console.log('🟡 Fastify response:', {
      statusCode: response.statusCode,
      headers: Object.keys(response.headers),
    });

    // ✅ FIX: Safe logger call
    try {
      if (logger && typeof logger.info === 'function') {
        logger.info('Fastify response:', {
          statusCode: response.statusCode,
        });
      }
    } catch (loggerError) {
      // Ignore logger errors
    }

    // Set response headers
    Object.keys(response.headers).forEach(key => {
      const value = response.headers[key];
      if (value !== undefined) {
        res.setHeader(key, value);
      }
    });

    // Set status code
    res.status(response.statusCode);

    // Send response
    // ✅ FIX: Use rawPayload (Buffer) to prevent binary data corruption
    // fastify-inject converts Buffer to string in .payload, which corrupts binary files (WAV, etc.)
    // A whole answer may not exceed 4.5 MB either, a streamed one may: a large project has to open again
    if (response.rawPayload.length > 4_000_000) {
      res.removeHeader('content-length');
      const piece = 1024 * 1024;
      const { rawPayload } = response;
      Readable.from((function* () {
        for (let at = 0; at < rawPayload.length; at += piece) yield rawPayload.subarray(at, at + piece);
      })()).pipe(res);
      await finished(res);
    } else {
      res.send(response.rawPayload);
    }
  } catch (error) {
    // ✅ Enhanced error logging (console.log for visibility)
    console.error('❌ Serverless function error:', error);
    console.error('Error details:', {
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      name: error instanceof Error ? error.name : undefined,
    });

    // ✅ FIX: Safe logger call
    try {
      if (logger && typeof logger.error === 'function') {
        logger.error('Serverless function error:', {
          error: error instanceof Error ? {
            message: error.message,
            stack: error.stack,
            name: error.name,
          } : error,
        });
      }
    } catch (loggerError) {
      // Ignore logger errors
      console.warn('Logger error (ignored):', loggerError);
    }

    // Send detailed error in development
    const errorResponse: any = {
      error: {
        message: 'Internal server error',
        code: 'INTERNAL_ERROR',
      },
    };

    if (process.env.NODE_ENV === 'development' || process.env.VERCEL_ENV === 'development') {
      errorResponse.error.details = error instanceof Error ? {
        message: error.message,
        stack: error.stack,
        name: error.name,
      } : String(error);
    }

    res.status(500).json(errorResponse);
  }
}

