import { apiClient } from '@/services/api';
import { playbackClock } from './playbackClock';

export function studioRequest(path, body, signal) {
  return apiClient.request('/studio' + path, {
    method: body === undefined ? 'GET' : 'POST', suppressToasts: true, signal,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

// The short-lived ticket is sent only in the first frame. Both transports carry
// the same allowlisted panel geometry. Project contents have a separate revision.
export function connectView(id, { onSession, onFrame, onPointer, onPlayback, isPilot, onClose }) {
  const base = '/sessions/' + id;
  const controller = new AbortController();
  const { signal } = controller;
  const clock = playbackClock();
  let ws, timer, connectTimeout, fallback = false;
  let inFlight = false, queued, retryPlayback;
  let lastAudio;

  async function publish() {
    if (signal.aborted || inFlight || !queued || !isPilot()) return;
    const sample = queued;
    queued = null;
    inFlight = true;
    const sent = clock.now();
    try {
      const result = await studioRequest(base + '/playback', {
        ...sample.packet, measuredAt: clock.at(sample.time),
      }, AbortSignal.any([signal, AbortSignal.timeout(2500)]));
      clock.observe(sent, result.serverTime);
    } catch (error) {
      if (!signal.aborted && !queued && (!error.status || error.status >= 500) && sample.retries < 2) {
        queued = { ...sample, retries: sample.retries + 1 };
        retryPlayback = setTimeout(() => { retryPlayback = null; publish(); }, 350);
      }
    } finally {
      inFlight = false;
      if (queued && !retryPlayback) publish();
    }
  }
  let last = null;
  let dirty = false, point = null, authenticated = false;
  const accept = ({ session, frame, point, closed, playback }) => {
    if (signal.aborted) return;
    if (closed) return onClose();
    if (session) onSession(session);
    const sample = playback || session?.playback;
    if (sample && !isPilot() && (!lastAudio || sample.epoch > lastAudio.epoch ||
        (sample.epoch === lastAudio.epoch && sample.n > lastAudio.n))) {
      lastAudio = sample;
      onPlayback?.(sample, clock.age(sample.at));
    }
    if (point && isPilot()) onPointer(point);
    if (frame && !isPilot()) onFrame(frame);
  };
  // Keep an audible background tab on the transport, without broadcasting
  // invisible pointer movements or keeping the foreground polling rate.
  async function exchange() {
    if (signal.aborted) return;
    try {
      if (!document.hidden || !isPilot()) {
        const packet = document.hidden ? undefined : isPilot() ? (dirty && last ? last : undefined) : (point ? { point } : undefined);
        dirty = false;
        point = null;
        const sent = clock.now();
        const result = await studioRequest(base + '/view', packet, AbortSignal.any([signal, AbortSignal.timeout(4500)]));
        clock.observe(sent, result.serverTime);
        accept(result);
      }
    } catch { dirty = true; }
    if (!signal.aborted) timer = setTimeout(exchange, document.hidden ? 1500 : 480);
  }
  function startFallback() {
    if (signal.aborted || fallback) return;
    fallback = true;
    clearTimeout(connectTimeout);
    ws?.close();
    exchange();
  }
  async function start() {
    const endpoint = import.meta.env.VITE_STUDIO_WS_URL;
    if (!endpoint && import.meta.env.PROD && apiClient.baseURL === '/api') return startFallback();
    try {
      const sent = clock.now();
      const { ticket, serverTime } = await studioRequest(base + '/ticket', {}, signal);
      clock.observe(sent, serverTime);
      if (signal.aborted) return;
      const url = new URL(endpoint || '/ws/studio', new URL(apiClient.baseURL, location.href));
      if (url.protocol === 'http:') url.protocol = 'ws:';
      if (url.protocol === 'https:') url.protocol = 'wss:';
      ws = new WebSocket(url);
      connectTimeout = setTimeout(startFallback, 4500);
      ws.onopen = () => ws.send(JSON.stringify({ ticket }));
      ws.onmessage = ({ data }) => {
        if (fallback || signal.aborted) return;
        clearTimeout(connectTimeout);
        const msg = JSON.parse(data);
        authenticated = true;
        accept(msg);
        if (msg.session && last && dirty && isPilot()) {
          ws.send(JSON.stringify(last));
          dirty = false;
        }
      };
      ws.onclose = event => {
        if (signal.aborted || fallback) return;
        clearTimeout(connectTimeout);
        if (!authenticated) return startFallback();
        authenticated = false;
        onClose();
        if (event.code === 1008 || event.code === 1000) return;
        // Reconnect to the same transport as the peer after a transient drop.
        timer = setTimeout(start, 1600);
      };
    } catch { startFallback(); }
  }
  queueMicrotask(() => { if (!signal.aborted) start(); });
  return {
    playback(packet) {
      if (signal.aborted || !isPilot()) return;
      clearTimeout(retryPlayback);
      retryPlayback = null;
      queued = { packet, time: clock.now(), retries: 0 };
      publish();
    },
    point(value) {
      if (signal.aborted || isPilot()) return;
      if (fallback) point = value;
      else if (authenticated && ws?.readyState === 1 && ws.bufferedAmount < 65536) ws.send(JSON.stringify({ point: value }));
    },
    send(frame) {
      if (signal.aborted || !isPilot()) return;
      last = last?.epoch === frame.epoch ? { ...last, ...frame } : frame;
      dirty = true;
      if (!fallback && authenticated && ws?.readyState === 1 && ws.bufferedAmount < 65536) {
        ws.send(JSON.stringify(frame));
        dirty = false;
      }
    },
    close() {
      controller.abort();
      clearTimeout(retryPlayback);
      clearTimeout(timer);
      clearTimeout(connectTimeout);
      ws?.close();
    },
  };
}
