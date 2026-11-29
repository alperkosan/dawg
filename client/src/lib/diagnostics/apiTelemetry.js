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

function notify() {
  const snapshot = getSnapshot();
  listeners.forEach((fn) => {
    try {
      fn(snapshot);
    } catch { /* ignore listener errors */ }
  });
}

/**
 * Extract the first meaningful app caller frame from an Error stack
 * (skipping apiTelemetry.js and api.js itself).
 */
export function captureCallerHint() {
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
      // Clean Vite URL like http://localhost:5173/src/hooks/useProjectManager.js?t=123:283:35 -> useProjectManager.js:283
      const match = line.match(/\/src\/([^?\s:]+)(?:\?[^:]*)?:(\d+)/);
      if (match) {
        return `${match[1]}:${match[2]}`;
      }
      const fnMatch = line.match(/at\s+([^\s(]+)/);
      if (fnMatch) return fnMatch[1];
    }
  } catch { /* ignore */ }
  return 'unknown';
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
  const caller = callerHint || captureCallerHint();
  const key = normalizeEndpointKey(upperMethod, endpoint);

  // Sliding 10s burst detection
  const recent = (endpointBurstTimestamps.get(key) || []).filter((ts) => now - ts < BURST_WINDOW_MS);
  recent.push(now);
  endpointBurstTimestamps.set(key, recent);

  let isLoopSuspect = false;
  if (recent.length >= BURST_THRESHOLD) {
    isLoopSuspect = true;
    const lastAlert = loopAlerts[0];
    if (!lastAlert || lastAlert.endpoint !== key || now - lastAlert.detectedAt > 5000) {
      const alert = {
        id: nextId++,
        endpoint: key,
        count: recent.length,
        caller,
        detectedAt: now,
      };
      loopAlerts = [alert, ...loopAlerts].slice(0, 20);
      console.error(
        `🚨 [DAWG API LOOP] ${key} fired ${recent.length}x in 10s! Caller: ${caller}`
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

  notify();
}

/**
 * Record a client-side skipped request (prevented by 429 circuit breaker).
 */
export function logSkippedRequest(method, endpoint, reason, callerHint = null) {
  const entry = {
    id: nextId++,
    timestamp: Date.now(),
    method: (method || 'GET').toUpperCase(),
    endpoint,
    endpointKey: normalizeEndpointKey(method, endpoint),
    caller: callerHint || captureCallerHint(),
    status: 'SKIPPED_429',
    durationMs: 0,
    error: reason,
    isLoopSuspect: false,
    rateLimitRemaining: rateLimitState.remaining,
  };
  entries.unshift(entry);
  if (entries.length > MAX_ENTRIES) entries.length = MAX_ENTRIES;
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
}
