import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiClient } from '@/services/api';
import { connectView } from '@/features/sessions/sessionTransport';

vi.mock('@/services/api', () => ({ apiClient: { request: vi.fn(), baseURL: '/api' } }));

const session = { id: 'room', epoch: 1, seq: 0 };
const address = 'wss://gateway.example/ws/studio';
let transport, issue, view, hooks;
const sockets = [];
class Socket {
  readyState = 0;
  bufferedAmount = 0;
  sent = [];
  constructor(url) {
    this.url = String(url);
    sockets.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen();
  }
  send(raw) {
    expect(this.readyState).toBe(1);
    this.sent.push(JSON.parse(raw));
  }
  message(body) {
    this.onmessage({ data: JSON.stringify(body) });
  }
  close(code = 1000) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ code });
  }
}
const tick = ms => vi.advanceTimersByTimeAsync(ms);
async function join(pilot = false) {
  hooks = {
    isPilot: () => pilot, onSession: vi.fn(), onClose: vi.fn(),
    onFrame: vi.fn(), onPointer: vi.fn(), onPlayback: vi.fn(),
  };
  transport = connectView(session.id, hooks);
  await tick(0);
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('location', new URL('https://studio.example/daw'));
  vi.stubEnv('PROD', true);
  vi.stubEnv('VITE_STUDIO_WS_URL', '');
  vi.stubEnv('VITE_STUDIO_WS_ORIGINS', 'wss://other.example, wss://gateway.example/');
  let n = 0;
  issue = vi.fn(async () => ({ ticket: 'ticket-' + ++n, wsUrl: address }));
  view = vi.fn(async () => ({ session }));
  apiClient.request.mockImplementation((path, options) => {
    if (path === '/studio/sessions/room/ticket') return issue(options);
    if (path === '/studio/sessions/room/view') return view(options);
    throw new Error('Unexpected ' + path);
  });
});
afterEach(() => {
  transport?.close();
  sockets.length = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  apiClient.request.mockReset();
});

it('discovers a trusted room gateway even with a relative production API and no fixed address', async () => {
  await join();
  const [socket] = sockets;
  expect(socket.url).toBe(address);
  expect(socket.sent).toEqual([]);
  socket.open();
  transport.point({ epoch: 1, x: 0.2, y: 0.6 });
  expect(socket.sent).toEqual([{ ticket: 'ticket-1' }]);
  socket.message({ session });
  expect(hooks.onSession).toHaveBeenCalledWith(session);
  expect(socket.sent[1]).toEqual({ point: { epoch: 1, x: 0.2, y: 0.6 } });
  expect(view).not.toHaveBeenCalled();
});

it('accepts same-origin secure upgrades and explicitly allowed local gateways', async () => {
  issue.mockResolvedValueOnce({ ticket: 'local', wsUrl: 'wss://studio.example/ws/studio' });
  await join();
  expect(sockets[0].url).toBe('wss://studio.example/ws/studio');
  transport.close();
  vi.stubGlobal('location', new URL('http://127.0.0.1:5173/daw'));
  vi.stubEnv('VITE_STUDIO_WS_ORIGINS', 'ws://127.0.0.1:3102');
  issue.mockResolvedValueOnce({ ticket: 'local', wsUrl: 'ws://127.0.0.1:3102/ws/studio' });
  await join();
  expect(sockets[1].url).toBe('ws://127.0.0.1:3102/ws/studio');
});

it('uses the API origin on Fluid, then gets a new ticket after the invocation ends', async () => {
  issue.mockResolvedValueOnce({ ticket: 'first', sameOriginWs: true })
    .mockResolvedValueOnce({ ticket: 'second', sameOriginWs: true });
  await join();
  expect(sockets[0].url).toBe('wss://studio.example/ws/studio');
  sockets[0].open();
  sockets[0].message({ session });
  sockets[0].close(1012);
  expect(view).toHaveBeenCalledOnce();
  await tick(1600);
  sockets[1].open();
  expect(sockets[1].sent).toEqual([{ ticket: 'second' }]);
  sockets[1].message({ session });
  const polls = view.mock.calls.length;
  await tick(1000);
  expect(view).toHaveBeenCalledTimes(polls);
});

it('keeps an HTTP-only deployment on HTTP after one discovery request', async () => {
  issue.mockResolvedValue({ ticket: 'only-once' });
  await join();
  await tick(30000);
  expect(sockets).toHaveLength(0);
  expect(issue).toHaveBeenCalledTimes(1);
  expect(view.mock.calls.length).toBeGreaterThan(30);
});

it('respects a legacy configured endpoint and the development proxy for older servers', async () => {
  issue.mockResolvedValue({ ticket: 'fixed' });
  vi.stubEnv('VITE_STUDIO_WS_URL', 'https://fixed.example/ws/studio');
  await join();
  expect(sockets[0].url).toBe('wss://fixed.example/ws/studio');
  transport.close();
  vi.stubEnv('VITE_STUDIO_WS_URL', '');
  vi.stubEnv('PROD', false);
  vi.stubGlobal('location', new URL('http://localhost:5173/daw'));
  await join();
  expect(sockets[1].url).toBe('ws://localhost:5173/ws/studio');
});

it.each([
  'wss://gateway.example.untrusted.test/ws/studio',
  'wss://gateway.example/other-channel',
  'wss://gateway.example:1234/ws/studio',
  'wss://user@gateway.example/ws/studio',
  'wss://gateway.example/ws/studio?tag=1',
  'wss://gateway.example/ws/studio#fragment',
  'http://gateway.example/ws/studio',
  'ws://gateway.example/ws/studio',
  'ws://localhost:5173/ws/studio',
  '/ws/studio',
])('never spends a ticket on an untrusted address %s', async wsUrl => {
  vi.stubEnv('VITE_STUDIO_WS_ORIGINS', 'wss://gateway.example,ws://gateway.example,ws://localhost:5173');
  issue.mockResolvedValue({ ticket: 'private', wsUrl });
  await join();
  expect(sockets).toHaveLength(0);
  expect(view).toHaveBeenCalledOnce();
});

it('keeps polling through reconnect, then ignores late HTTP data and stale socket events', async () => {
  const delayed = Promise.withResolvers();
  view.mockReturnValueOnce(delayed.promise);
  await join();
  const [first] = sockets;
  first.open();
  first.message({ session });
  first.close(1012);
  expect(hooks.onClose).toHaveBeenCalledOnce();
  expect(view).toHaveBeenCalledOnce();
  const { signal } = view.mock.calls[0][0];
  await tick(1500);
  const second = sockets[1];
  second.open();
  expect(second.sent).toEqual([{ ticket: 'ticket-2' }]);
  expect(signal.aborted).toBe(false);
  const next = { ...session, seq: 2, playback: { epoch: 1, n: 5 } };
  second.message({ session: next });
  expect(signal.aborted).toBe(true);
  first.message({ closed: true });
  first.onclose({ code: 1008 });
  delayed.resolve({ session, frame: { n: 999 }, closed: true });
  await tick(3000);
  expect(hooks.onClose).toHaveBeenCalledOnce();
  expect(hooks.onSession).toHaveBeenCalledTimes(2);
  expect(hooks.onSession).toHaveBeenLastCalledWith(next);
  expect(hooks.onPlayback).toHaveBeenCalledOnce();
  expect(hooks.onFrame).not.toHaveBeenCalled();
  expect(view).toHaveBeenCalledOnce();
  expect(issue).toHaveBeenCalledTimes(2);
});

it('sends a complete current layout on reconnect even when already flushed via HTTP', async () => {
  await join(true);
  const [first] = sockets;
  first.open();
  first.message({ session });
  const layout = { epoch: 1, n: 1, v: 1, layout: { piano: 'drums' } };
  transport.send(layout);
  first.close(1006);
  transport.send({ epoch: 1, n: 2, v: 1, pointer: { x: 1, y: 2 } });
  await tick(1500);
  const second = sockets[1];
  second.open();
  second.message({ session });
  const latest = { ...layout, n: 2, pointer: { x: 1, y: 2 } };
  expect(JSON.parse(view.mock.calls[1][0].body)).toEqual(latest);
  expect(second.sent).toEqual([{ ticket: 'ticket-2' }, latest]);
  second.close(1011);
  await tick(1500);
  sockets[2].open();
  sockets[2].message({ session: { ...session, epoch: 2 } });
  expect(sockets[2].sent).toEqual([{ ticket: 'ticket-3' }]);
});

it('times out a stalled ticket, backs off failed handshakes and detects a half-open gateway', async () => {
  const slow = Promise.withResolvers();
  issue.mockReturnValueOnce(slow.promise);
  await join();
  await tick(4500);
  expect(issue.mock.calls[0][0].signal.aborted).toBe(true);
  expect(view).toHaveBeenCalledOnce();
  await tick(1500);
  sockets[0].close(1006);
  await tick(2999);
  expect(sockets).toHaveLength(1);
  slow.resolve({ ticket: 'stale', wsUrl: address });
  await tick(1);
  expect(sockets).toHaveLength(2);
  sockets[1].open();
  sockets[1].message({ session });
  await tick(15000);
  sockets[1].message({ session });
  await tick(19999);
  expect(sockets[1].readyState).toBe(1);
  await tick(1);
  expect(sockets[1].readyState).toBe(3);
  await tick(1500);
  expect(sockets).toHaveLength(3);
  await tick(4500);
  expect(sockets[2].readyState).toBe(3);
  transport.close();
  const calls = apiClient.request.mock.calls.length;
  await tick(65000);
  expect(apiClient.request).toHaveBeenCalledTimes(calls);
});

it('does not accept another room or a playback event before authenticating', async () => {
  await join();
  sockets[0].open();
  sockets[0].message({ session: { ...session, id: 'other' } });
  await tick(1500);
  sockets[1].open();
  sockets[1].message({ playback: { n: 1, epoch: 1 } });
  expect(sockets.map(socket => socket.readyState)).toEqual([3, 3]);
  expect(hooks.onPlayback).not.toHaveBeenCalled();
  expect(hooks.onSession.mock.calls.every(([received]) => received.id === 'room')).toBe(true);
});

it.each(['before', 'after'])('stops all traffic on policy close %s authentication', async when => {
  await join();
  sockets[0].open();
  if (when === 'after') sockets[0].message({ session });
  sockets[0].close(1008);
  await tick(35000);
  expect(hooks.onClose).toHaveBeenCalledOnce();
  expect(view).not.toHaveBeenCalled();
  expect(issue).toHaveBeenCalledOnce();
});

it('stops active HTTP polling and future attempts when reauthorization is denied', async () => {
  await join();
  sockets[0].close(1006);
  issue.mockRejectedValueOnce({ status: 403 });
  await tick(1500);
  const calls = apiClient.request.mock.calls.length;
  await tick(45000);
  expect(hooks.onClose).toHaveBeenCalledOnce();
  expect(apiClient.request).toHaveBeenCalledTimes(calls);
});

it('sends the playhead through a capable gateway immediately while HTTP persists it', async () => {
  await join(true);
  sockets[0].open();
  sockets[0].message({ session, livePlayback: true });
  const pending = Promise.withResolvers();
  apiClient.request.mockReturnValueOnce(pending.promise);
  const packet = { seq: 0, epoch: 1, n: 42, state: 'playing' };
  transport.playback(packet);
  expect(sockets[0].sent.at(-1)).toMatchObject({ playback: packet });
  expect(JSON.parse(apiClient.request.mock.calls.at(-1)[1].body)).toMatchObject(packet);
  transport.playback({ ...packet, n: 43, state: 'paused' });
  expect(sockets[0].sent.at(-1).playback.n).toBe(43);
  apiClient.request.mockResolvedValueOnce({ accepted: true, serverTime: Date.now() });
  pending.resolve({ accepted: true, serverTime: Date.now() });
  await tick(0);
  expect(JSON.parse(apiClient.request.mock.calls.at(-1)[1].body).n).toBe(43);
});

it('ignores persisted duplicates and older positions after a live stop', async () => {
  await join();
  const socket = sockets[0];
  socket.open();
  socket.message({ session, livePlayback: true });
  const playback = { epoch: 1, n: 45, seq: 0, state: 'stopped', at: Date.now() };
  socket.message({ playback });
  socket.message({ session: { ...session, playback: { ...playback, n: 44, state: 'playing' } } });
  socket.message({ session: { ...session, playback } });
  expect(hooks.onPlayback).toHaveBeenCalledOnce();
  expect(hooks.onPlayback.mock.calls[0][0].state).toBe('stopped');
});
