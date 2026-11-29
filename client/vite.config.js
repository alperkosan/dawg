import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import fs from 'fs'

const LOG_DIR = path.resolve(__dirname, '.dawg-logs')
const CLIENT_LOG_FILE = path.join(LOG_DIR, 'api-telemetry.jsonl')
const PROXY_LOG_FILE = path.join(LOG_DIR, 'proxy-requests.jsonl')
const MAX_LOG_BYTES = 1024 * 1024 // 1 MB rotation cap

function appendJsonLine(filePath, record) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true })
    try {
      const stat = fs.statSync(filePath)
      if (stat.size > MAX_LOG_BYTES) {
        // Keep last half of the log file when rotating
        const content = fs.readFileSync(filePath, 'utf8')
        const lines = content.split('\n').filter(Boolean)
        const kept = lines.slice(Math.floor(lines.length / 2)).join('\n') + '\n'
        fs.writeFileSync(filePath, kept, 'utf8')
      }
    } catch { /* file may not exist yet */ }
    fs.appendFileSync(filePath, JSON.stringify(record) + '\n', 'utf8')
  } catch { /* never break dev server on log write errors */ }
}

function dawgTelemetryDiskLogger() {
  return {
    name: 'dawg-telemetry-disk-logger',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__dawg_log', (req, res, next) => {
        if (req.method !== 'POST') return next()
        let body = ''
        req.on('data', (chunk) => {
          body += chunk
          if (body.length > 256 * 1024) body = body.slice(0, 256 * 1024)
        })
        req.on('end', () => {
          try {
            const parsed = JSON.parse(body || '{}')
            const events = Array.isArray(parsed.events) ? parsed.events : [parsed]
            for (const ev of events) {
              if (ev && typeof ev === 'object') {
                appendJsonLine(CLIENT_LOG_FILE, {
                  loggedAt: new Date().toISOString(),
                  ...ev,
                })
              }
            }
          } catch { /* ignore malformed payload */ }
          res.statusCode = 204
          res.end()
        })
      })
    },
  }
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), dawgTelemetryDiskLogger()],
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
        secure: false,
        configure: (proxy) => {
          proxy.on('proxyRes', (proxyRes, req) => {
            appendJsonLine(PROXY_LOG_FILE, {
              loggedAt: new Date().toISOString(),
              method: req.method,
              url: req.url,
              status: proxyRes.statusCode,
              rateLimitLimit: proxyRes.headers['x-ratelimit-limit'] ?? null,
              rateLimitRemaining: proxyRes.headers['x-ratelimit-remaining'] ?? null,
              rateLimitReset: proxyRes.headers['x-ratelimit-reset'] ?? null,
              retryAfter: proxyRes.headers['retry-after'] ?? null,
              referer: req.headers.referer ?? null,
            })
          })
          proxy.on('error', (err, req) => {
            appendJsonLine(PROXY_LOG_FILE, {
              loggedAt: new Date().toISOString(),
              method: req.method,
              url: req.url,
              status: 'PROXY_ERR',
              error: err?.message || String(err),
              referer: req.headers.referer ?? null,
            })
          })
        },
      },
      '/ws': {
        target: 'ws://localhost:3001',
        ws: true,
        changeOrigin: true,
      },
    },
  },
  worker: {
    // Workers need ES modules to allow code-splitting (IIFE breaks Vite build on Vercel)
    format: 'es'
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@/components': path.resolve(__dirname, './src/components'),
      '@/features': path.resolve(__dirname, './src/features'),
      '@/lib': path.resolve(__dirname, './src/lib'),
      '@/store': path.resolve(__dirname, './src/store'),
      '@/config': path.resolve(__dirname, './src/config'),
      '@/layout': path.resolve(__dirname, './src/layout'),
      '@/assets': path.resolve(__dirname, './src/assets'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // ✅ CODE SPLITTING: Manual chunks for better optimization
        manualChunks: {
          // Vendor chunks - separate large dependencies
          'react-vendor': ['react', 'react-dom', 'react-router-dom'],
          'audio-vendor': [
            // Large audio libraries can be split if needed
          ],
          // Feature-based chunks
          'pages': [
            './src/pages/AdminPanel',
            './src/pages/ProjectsPage',
            './src/pages/RenderPage',
          ],
          'media': [
            './src/features/media_panel/MediaPanel',
          ],
        },
        // Chunk size warning limit (default: 500KB)
        chunkSizeWarningLimit: 1000, // Increase to 1MB for audio apps
      },
    },
    // Target modern browsers for better tree-shaking
    target: 'esnext',
    // Minify options
    minify: 'esbuild',
    // Source maps for production debugging (optional)
    sourcemap: false,
  },
})

