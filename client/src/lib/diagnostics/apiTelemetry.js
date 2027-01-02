/**
 * DAWG API Telemetry & Diagnostic Logger
 *
 * Captures every backend HTTP request with:
 * - Method, endpoint, status code, duration (ms), timestamp
 * - Rate-limit headers (x-ratelimit-limit / remaining / reset / retry-after)
 * - Automatic caller stack extraction (which component/hook triggered the request)
 * - Sliding-window loop/burst detection (>= 8 identical endpoint calls in 10s)
 * - Global 429 cooldown tracking to prevent background requests from extending bans
 * - Reactive subscriber store for the live ApiLogOverlay (`Ctrl+Shift+L`)
 * - DevTools helper at `window.__dawgLog`
 */

const MAX_ENTRIES = 250;
const BURST_WINDOW_MS = 10_000;
const BURST_THRESHOLD = 8;

let nextId = 1;
const entries = [];
const listeners = new Set();
const endpointBurstTimestamps = new Map(); // normalizedKey -> number[]

let rateLimitState = {
  limit: null,
  remaining: null,
  resetAt: null,
  blockedUntil: 0,
  last429At: null,
  total429Count: 0,
};

let loopAlerts = []; // { id, endpoint, count, caller, detectedAt }

// --- Dev Disk Logger Sink (POST /__dawg_log -> client/.dawg-logs/api-telemetry.jsonl) ---
const IS_DEV_BROWSER =
  typeof window !== 'undefined' &&
  typeof import.meta !== 'undefined' &&
  Boolean(import.meta.env?.DEV);

const diskQueue = [];
let diskFlushTimer = null;

function flushDiskQueue() {
  if (!IS_DEV_BROWSER || diskQueue.length === 0) return;
  const batch = diskQueue.splice(0, 50);
  const payload = JSON.stringify({ events: batch });
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([payload], { type: 'application/json' });
      const sent = navigator.sendBeacon('/__dawg_log', blob);
      if (sent) return;
    }
    const rawFetch = window.__dawgOriginalFetch || window.fetch;
    rawFetch('/__dawg_log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  } catch { /* never disrupt app */ }
}

function enqueueDiskEvent(event, urgent = false) {
  if (!IS_DEV_BROWSER) return;
  diskQueue.push({
    ...event,
    pageUrl: typeof window !== 'undefined' ? window.location.pathname + window.location.search : '',
  });
  if (diskQueue.length > 200) {
    diskQueue.splice(0, diskQueue.length - 200);
  }
  if (urgent || diskQueue.length >= 15) {
    if (diskFlushTimer) {
      clearTimeout(diskFlushTimer);
      diskFlushTimer = null;
    }
    flushDiskQueue();
  } else if (!diskFlushTimer) {
    diskFlushTimer = setTimeout(() => {
      diskFlushTimer = null;
      flushDiskQueue();
    }, 400);
  }
}

if (IS_DEV_BROWSER) {
  window.addEventListener('pagehide', flushDiskQueue);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushDiskQueue();
  });
}

function notify() {
  const snapshot = getSnapshot();
  listeners.forEach((fn) => {
    try {
      fn(snapshot);
    } catch { /* ignore listener errors */ }
  });
}

/**
 * Extract meaningful app caller frames from an Error stack
 * (skipping apiTelemetry.js and api.js itself).
 */
export function captureCallerStack(maxFrames = 3) {
  const frames = [];
  try {
    const stack = new Error().stack || '';
    const lines = stack.split('\n').slice(2);
    for (const raw of lines) {
      const line = raw.trim();
      if (
        !line ||
        line.includes('apiTelemetry') ||
        line.includes('services/api.js') ||
        line.includes('node_modules')
      ) {
        continue;
      }
      // Clean Vite URL like http://localhost:5173/src/hooks/useProjectManager.js?t=123:283:35 -> hooks/useProjectManager.js:283
      const match = line.match(/\/src\/([^?\s:]+)(?:\?[^:]*)?:(\d+)/);
      if (match) {
        const frame = `${match[1]}:${match[2]}`;
        if (!frames.includes(frame)) frames.push(frame);
        if (frames.length >= maxFrames) break;
        continue;
      }
      const fnMatch = line.match(/at\s+([^\s(]+)/);
      if (fnMatch && frames.length === 0) {
        frames.push(fnMatch[1]);
      }
    }
  } catch { /* ignore */ }
  return frames;
}

export function captureCallerHint() {
  const frames = captureCallerStack(1);
  return frames[0] || 'unknown';
}

function normalizeEndpointKey(method, endpoint) {
  const pathOnly = String(endpoint || '').split('?')[0];
  // Collapse UUIDs so /projects/<uuid> groups cleanly
  const normalized = pathOnly.replace(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
    ':id'
  );
  return `${(method || 'GET').toUpperCase()} ${normalized}`;
}

/**
 * Check if backend is currently in a 429 cooldown window.
 */
export function getRateLimitCooldownMs() {
  return Math.max(0, rateLimitState.blockedUntil - Date.now());
}

/**
 * Record the start of an API request. Returns a handle for `finishApiRequest`.
 */
export function startApiRequest(method, endpoint, callerHint = null) {
  const now = Date.now();
  const upperMethod = (method || 'GET').toUpperCase();
  const callerStack = captureCallerStack(3);
  const caller = callerHint || callerStack[0] || 'unknown';
  const key = normalizeEndpointKey(upperMethod, endpoint);

  // Sliding 10s burst detection
  const recent = (endpointBurstTimestamps.get(key) || []).filter((ts) => now - ts < BURST_WINDOW_MS);
  recent.push(now);
  endpointBurstTimestamps.set(key, recent);

  let isLoopSuspect = false;
  // HTTP-only sessions exchange at most one cursor frame every 480 ms.
  // During a ruler drag the transport publishes at most every 135 ms.
  const threshold = key.endsWith('/studio/sessions/:id/view') ? 26
    : key.endsWith('/studio/sessions/:id/playback') ? 80
    // Three requests for every sound of a pack are no loop
    : / \/assets\/upload\//.test(key) ? Infinity : BURST_THRESHOLD;
  if (recent.length >= threshold) {
    isLoopSuspect = true;
    const lastAlert = loopAlerts[0];
    if (!lastAlert || lastAlert.endpoint !== key || now - lastAlert.detectedAt > 5000) {
      const alert = {
        id: nextId++,
        endpoint: key,
        count: recent.length,
        caller,
        callerStack,
        detectedAt: now,
      };
      loopAlerts = [alert, ...loopAlerts].slice(0, 20);
      console.error(
        `🚨 [DAWG API LOOP] ${key} fired ${recent.length}x in 10s! Caller: ${caller}`
      );
      enqueueDiskEvent(
        {
          type: 'LOOP_ALERT',
          endpoint: key,
          countIn10s: recent.length,
          caller,
          callerStack,
        },
        true
      );
    }
  }

  const entry = {
    id: nextId++,
    timestamp: now,
    method: upperMethod,
    endpoint,
    endpointKey: key,
    caller,
    callerStack,
    status: 'PENDING',
    durationMs: null,
    error: null,
    isLoopSuspect,
    rateLimitRemaining: rateLimitState.remaining,
  };

  entries.unshift(entry);
  if (entries.length > MAX_ENTRIES) {
    entries.length = MAX_ENTRIES;
  }
  notify();

  return { entry, startedAt: performance.now() };
}

/**
 * Record the completion (success or failure) of an API request.
 */
export function finishApiRequest(handle, { status, headers = null, error = null } = {}) {
  if (!handle?.entry) return;
  const durationMs = Math.round(performance.now() - handle.startedAt);
  handle.entry.status = status ?? 'NET_ERR';
  handle.entry.durationMs = durationMs;
  handle.entry.error = error ? String(error) : null;

  if (headers && typeof headers.get === 'function') {
    const limit = Number(headers.get('x-ratelimit-limit'));
    const remaining = Number(headers.get('x-ratelimit-remaining'));
    const reset = Number(headers.get('x-ratelimit-reset'));
    const retryAfter = Number(headers.get('retry-after'));

    if (Number.isFinite(limit) && limit > 0) rateLimitState.limit = limit;
    if (Number.isFinite(remaining)) {
      rateLimitState.remaining = remaining;
      handle.entry.rateLimitRemaining = remaining;
    }
    if (Number.isFinite(reset) && reset > 0) {
      // Fastify rate-limit sends seconds until reset
      rateLimitState.resetAt = Date.now() + reset * 1000;
    }

    if (status === 429) {
      const cooldownSec = Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter
        : (Number.isFinite(reset) && reset > 0 ? reset : 60);
      rateLimitState.blockedUntil = Date.now() + cooldownSec * 1000;
      rateLimitState.last429At = Date.now();
      rateLimitState.total429Count += 1;
      console.error(
        `🛑 [DAWG 429 RATE LIMIT] ${handle.entry.method} ${handle.entry.endpoint} | Caller: ${handle.entry.caller} | Retry in ${cooldownSec}s`
      );
    }
  } else if (status === 429) {
    rateLimitState.blockedUntil = Date.now() + 60_000;
    rateLimitState.last429At = Date.now();
    rateLimitState.total429Count += 1;
  }

  const isUrgent =
    handle.entry.isLoopSuspect ||
    status === 429 ||
    status === 'NET_ERR' ||
    (typeof status === 'number' && status >= 400);

  enqueueDiskEvent(
    {
      type: 'API_REQUEST',
      method: handle.entry.method,
      endpoint: handle.entry.endpoint,
      endpointKey: handle.entry.endpointKey,
      status: handle.entry.status,
      durationMs,
      caller: handle.entry.caller,
      callerStack: handle.entry.callerStack,
      rateLimitRemaining: handle.entry.rateLimitRemaining,
      rateLimitLimit: rateLimitState.limit,
      isLoopSuspect: handle.entry.isLoopSuspect,
      error: handle.entry.error,
    },
    isUrgent
  );

  notify();
}

/**
 * Record a client-side skipped request (prevented by 429 circuit breaker).
 */
export function logSkippedRequest(method, endpoint, reason, callerHint = null) {
  const callerStack = captureCallerStack(3);
  const caller = callerHint || callerStack[0] || 'unknown';
  const entry = {
    id: nextId++,
    timestamp: Date.now(),
    method: (method || 'GET').toUpperCase(),
    endpoint,
    endpointKey: normalizeEndpointKey(method, endpoint),
    caller,
    callerStack,
    status: 'SKIPPED_429',
    durationMs: 0,
    error: reason,
    isLoopSuspect: false,
    rateLimitRemaining: rateLimitState.remaining,
  };
  entries.unshift(entry);
  if (entries.length > MAX_ENTRIES) entries.length = MAX_ENTRIES;
  enqueueDiskEvent(
    {
      type: 'SKIPPED_429',
      method: entry.method,
      endpoint: entry.endpoint,
      endpointKey: entry.endpointKey,
      caller,
      callerStack,
      error: reason,
    },
    true
  );
  notify();
}

export function getSnapshot() {
  const now = Date.now();
  const lastMinute = entries.filter((e) => now - e.timestamp <= 60_000 && e.status !== 'SKIPPED_429');
  const errorCount = entries.filter(
    (e) => (typeof e.status === 'number' && e.status >= 400) || e.status === 'NET_ERR'
  ).length;

  // Group counts by normalized endpoint (last 60s)
  const grouped = new Map();
  for (const e of lastMinute) {
    const prev = grouped.get(e.endpointKey) || {
      endpointKey: e.endpointKey,
      count: 0,
      errors: 0,
      lastCaller: e.caller,
      lastStatus: e.status,
    };
    prev.count += 1;
    if ((typeof e.status === 'number' && e.status >= 400) || e.status === 'NET_ERR') {
      prev.errors += 1;
    }
    grouped.set(e.endpointKey, prev);
  }

  const topEndpoints = Array.from(grouped.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  return {
    entries: [...entries],
    reqLastMinute: lastMinute.length,
    errorCount,
    rateLimit: { ...rateLimitState, cooldownMs: getRateLimitCooldownMs() },
    loopAlerts: [...loopAlerts],
    topEndpoints,
  };
}

export function subscribeApiTelemetry(listener) {
  listeners.add(listener);
  listener(getSnapshot());
  return () => listeners.delete(listener);
}

export function clearApiTelemetry() {
  entries.length = 0;
  loopAlerts = [];
  endpointBurstTimestamps.clear();
  notify();
}

export function exportTelemetryReport() {
  const snap = getSnapshot();
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      url: typeof window !== 'undefined' ? window.location.href : '',
      rateLimit: snap.rateLimit,
      reqLastMinute: snap.reqLastMinute,
      errorCount: snap.errorCount,
      loopAlerts: snap.loopAlerts,
      topEndpoints: snap.topEndpoints,
      recentRequests: snap.entries.slice(0, 80),
    },
    null,
    2
  );
}

// Expose handy DevTools inspector on window.__dawgLog
if (typeof window !== 'undefined') {
  window.__dawgLog = {
    summary: () => {
      const snap = getSnapshot();
      console.group('📊 DAWG API Telemetry Summary');
      console.log('Requests (last 60s):', snap.reqLastMinute);
      console.log('Rate Limit:', snap.rateLimit);
      console.table(snap.topEndpoints);
      if (snap.loopAlerts.length) {
        console.warn('Loop Alerts:');
        console.table(snap.loopAlerts);
      }
      console.groupEnd();
      return snap;
    },
    recent: (n = 25) => {
      const list = entries.slice(0, n).map((e) => ({
        time: new Date(e.timestamp).toLocaleTimeString(),
        method: e.method,
        endpoint: e.endpoint,
        status: e.status,
        ms: e.durationMs,
        rem: e.rateLimitRemaining,
        caller: e.caller,
        error: e.error || '',
      }));
      console.table(list);
      return list;
    },
    errors: () => {
      const errs = entries.filter(
        (e) => (typeof e.status === 'number' && e.status >= 400) || e.status === 'NET_ERR'
      );
      console.table(errs);
      return errs;
    },
    exportJson: () => exportTelemetryReport(),
    clear: () => clearApiTelemetry(),
  };

  // Dev-only lightweight observer for raw window.fetch('/api/...') calls that bypass ApiClient
  if (IS_DEV_BROWSER && typeof window.fetch === 'function' && !window.__dawgFetchPatched) {
    const originalFetch = window.fetch.bind(window);
    window.__dawgOriginalFetch = originalFetch;
    window.__dawgFetchPatched = true;

    window.fetch = function dawgObservedFetch(input, init) {
      const url = typeof input === 'string' ? input : input?.url || '';
      const isApiCall =
        (url.startsWith('/api/') || /https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/api\//.test(url)) &&
        !url.includes('/__dawg_log');

      if (!isApiCall) {
        return originalFetch(input, init);
      }

      // Skip calls already instrumented by services/api.js (ApiClient.request)
      const rawStack = new Error().stack || '';
      if (rawStack.includes('services/api.js')) {
        return originalFetch(input, init);
      }

      const method = (init?.method || (typeof input !== 'string' ? input?.method : null) || 'GET').toUpperCase();
      const normalizedPath = url.replace(/^https?:\/\/[^/]+/, '');
      const handle = startApiRequest(method, normalizedPath);

      return originalFetch(input, init).then(
        (res) => {
          finishApiRequest(handle, {
            status: res.status,
            headers: res.headers,
            error: res.ok ? null : `HTTP ${res.status} (raw fetch)`,
          });
          return res;
        },
        (err) => {
          finishApiRequest(handle, {
            status: 'NET_ERR',
            error: err?.message || String(err),
          });
          throw err;
        }
      );
    };
  }
}
