import { apiClient } from '@/services/api';
import { playbackClock } from './playbackClock';
import { studioSocket } from './studioSocket';

export function studioRequest(path, body, signal) {
  return apiClient.request('/studio' + path, {
    method: body === undefined ? 'GET' : 'POST', suppressToasts: true, signal,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

// The short-lived ticket is sent only in the first frame. Both transports carry
// the same allowlisted panel geometry. Project contents have a separate revision.
export function connectView(id, { onSession, onFrame, onPointer, onPlayback, isPilot, canPoint = () => !isPilot(), onClose }) {
  const base = '/sessions/' + id;
  const controller = new AbortController();
  const { signal } = controller;
  const clock = playbackClock();
  let polling, timer;
  let inFlight = false, queued, retryPlayback;
  let lastAudio, livePlayback = false;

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
  let dirty = false, point = null;
  const accept = ({ session, frame, point: incomingPoint, closed, playback }) => {
    if (signal.aborted) return;
    if (closed) return denied();
    if (session && onSession(session) === false) return false;
    if (session && !canPoint()) point = null;
    const sample = playback || session?.playback;
    if (sample && !isPilot() && (!lastAudio || sample.epoch > lastAudio.epoch ||
        (sample.epoch === lastAudio.epoch && sample.n > lastAudio.n))) {
      lastAudio = sample;
      onPlayback?.(sample, clock.age(sample.at));
    }
    if (incomingPoint && isPilot()) onPointer(incomingPoint);
    if (frame && !isPilot()) onFrame(frame);
  };
  // Keep an audible background tab on the transport, without broadcasting
  // invisible pointer movements or keeping the foreground polling rate.
  async function exchange(poll) {
    if (poll.aborted) return;
    try {
      if (!document.hidden || !isPilot()) {
        const packet = document.hidden ? undefined : isPilot() ? (dirty && last ? last : undefined) : (point && canPoint() ? { point } : undefined);
        dirty = false;
        point = null;
        const sent = clock.now();
        const result = await studioRequest(base + '/view', packet, AbortSignal.any([poll, AbortSignal.timeout(4500)]));
        if (poll.aborted) return;
        clock.observe(sent, result.serverTime);
        accept(result);
      }
    } catch (error) {
      if (poll.aborted) return;
      if (error.status === 401 || (error.status === 403 && error.code !== 'LISTENER_ONLY')) return denied();
      dirty = true;
    }
    if (!poll.aborted) timer = setTimeout(() => exchange(poll), document.hidden ? 1500 : 480);
  }

  function stopPolling() {
    clearTimeout(timer);
    polling?.abort();
    polling = null;
  }
  function close() {
    controller.abort();
    clearTimeout(retryPlayback);
    stopPolling();
  }
  function denied() {
    if (signal.aborted) return;
    close();
    onClose?.();
  }
  const send = studioSocket({
    id, apiBase: apiClient.baseURL, signal, onDenied: denied,
    async ticket(pending) {
      const sent = clock.now();
      const response = await studioRequest(base + '/ticket', {}, pending);
      if (!pending.aborted) clock.observe(sent, response.serverTime);
      return response;
    },
    onFallback(wasConnected) {
      livePlayback = false;
      if (wasConnected) onClose?.();
      if (signal.aborted || polling) return;
      polling = new AbortController();
      dirty = true;
      exchange(polling.signal);
    },
    onPacket(msg, first) {
      if (first) {
        livePlayback = msg.livePlayback === true;
        stopPolling();
      }
      if (accept(msg) === false) return;
      // A new gateway has no memory of the last layout already sent via HTTP.
      if (msg.session && last && last.epoch === msg.session.epoch && (first || dirty) && isPilot()) {
        dirty = !send(last);
      }
      if (first && point && point.epoch === msg.session.epoch && canPoint()) send({ point });
      if (first) point = null;
    },
  });
  return {
    playback(packet) {
      if (signal.aborted || !isPilot()) return;
      clearTimeout(retryPlayback);
      retryPlayback = null;
      const time = clock.now();
      // Keep HTTP as the recovery point. Both deliveries carry the same
      // monotonic n, so a delayed persisted copy cannot restart the song.
      if (livePlayback) send({ playback: { ...packet, measuredAt: clock.at(time) } });
      queued = { packet, time, retries: 0 };
      publish();
    },
    point(value) {
      if (signal.aborted || !canPoint()) return;
      point = send({ point: value }) ? null : value;
    },
    send(frame) {
      if (signal.aborted || !isPilot()) return;
      last = last?.epoch === frame.epoch ? { ...last, ...frame } : frame;
      dirty = !send(dirty ? last : frame);
    },
    close,
  };
}
