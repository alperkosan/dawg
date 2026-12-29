// A ticket can be spent exactly once. A discovered endpoint must belong to
// the API or an explicitly trusted gateway, even if the response is malformed.
function gatewayUrl(discovered, apiBase, sameOriginWs) {
  const configured = import.meta.env.VITE_STUDIO_WS_URL;
  if (!discovered && !configured && sameOriginWs !== true && import.meta.env.PROD && apiBase === '/api') return null;

  const base = new URL(apiBase, location.href);
  const socketUrl = value => {
    const url = new URL(value, base);
    if (url.protocol === 'http:') url.protocol = 'ws:';
    if (url.protocol === 'https:') url.protocol = 'wss:';
    return url;
  };
  const fixed = configured && socketUrl(configured);
  const fallback = socketUrl('/ws/studio');
  const target = discovered ? new URL(discovered) : fixed || fallback;
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname);
  if (target.protocol !== 'wss:' && !(target.protocol === 'ws:' && local && location.protocol === 'http:')) return null;
  if (target.username || target.password || target.hash || target.search) return null;
  if (discovered && target.pathname !== '/ws/studio') return null;
  const allowed = (import.meta.env.VITE_STUDIO_WS_ORIGINS || '').split(',').some(value => {
    if (!value.trim()) return false;
    try {
      const url = new URL(value.trim());
      return url.origin === target.origin && url.href === url.origin + '/';
    } catch { return false; }
  });
  if (target.origin !== fallback.origin && target.origin !== fixed?.origin && !allowed) return null;
  return target;
}

const CONNECT_MS = 4500;
const QUIET_MS = 20000; // the gateway renews membership every 5s

// Keep the HTTP path live during probes. Only the gateway's first authenticated
// room snapshot can take over, never a TCP open or a stale callback.
export function studioSocket({ id, apiBase, signal, ticket, onFallback, onPacket, onDenied }) {
  let current, retry;
  let delay = 1500;

  function dispose() {
    const previous = current;
    current = null;
    if (!previous) return;
    previous.pending.abort();
    clearTimeout(previous.deadline);
    previous.socket?.close();
  }

  function failed(attempt, retryable = true) {
    if (current !== attempt) return;
    dispose();
    onFallback(attempt.active);
    if (!retryable || signal.aborted) return;
    retry = setTimeout(start, delay * (0.8 + Math.random() * 0.4));
    delay = Math.min(delay * 2, 30000);
  }

  async function start() {
    if (signal.aborted || current) return;
    const attempt = { pending: new AbortController(), active: false };
    current = attempt;
    function arm(ms) {
      clearTimeout(attempt.deadline);
      attempt.deadline = setTimeout(() => failed(attempt), ms);
    }
    arm(CONNECT_MS);
    try {
      const data = await ticket(attempt.pending.signal);
      if (current !== attempt) return;
      let url;
      try { url = gatewayUrl(data.wsUrl, apiBase, data.sameOriginWs); } catch { /* invalid configuration */ }
      if (!url || !data.ticket || !globalThis.WebSocket) return failed(attempt, false);
      const ws = new WebSocket(url);
      attempt.socket = ws;
      arm(CONNECT_MS);
      ws.onopen = () => {
        if (current === attempt) ws.send(JSON.stringify({ ticket: data.ticket }));
      };
      ws.onmessage = ({ data }) => {
        if (current !== attempt) return;
        let msg;
        try { msg = JSON.parse(data); } catch { return failed(attempt); }
        if (msg?.closed) return onDenied();
        if (!msg || ((!attempt.active || msg.session) && msg.session?.id !== id)) return failed(attempt);
        const first = !attempt.active;
        attempt.active = true;
        delay = 1500;
        if (msg.session) arm(QUIET_MS);
        onPacket(msg, first);
      };
      ws.onclose = event => {
        if (current !== attempt) return;
        if (event.code === 1008) return onDenied();
        failed(attempt);
      };
    } catch (error) {
      if (current !== attempt) return;
      if (error.status === 401 || error.status === 403) return onDenied();
      failed(attempt, error.status !== 404);
    }
  }

  signal.addEventListener('abort', () => {
    clearTimeout(retry);
    dispose();
  }, { once: true });
  queueMicrotask(start);
  return packet => {
    const ws = current?.socket;
    if (!current?.active || ws?.readyState !== 1 || ws.bufferedAmount >= 65536) return false;
    ws.send(JSON.stringify(packet));
    return true;
  };
}
