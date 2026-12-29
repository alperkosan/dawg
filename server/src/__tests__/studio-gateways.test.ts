import { expect, it } from 'vitest';
import { gatewayForRoom, studioGateways } from '../services/studioGateways.js';

it('maps a room to one endpoint, independently of order, duplicate hosts and UUID case', () => {
  const a = 'wss://a.example/ws/studio', b = 'wss://b.example/ws/studio', c = 'wss://c.example/ws/studio';
  const endpoints = studioGateways([a, b, a].join(', '));
  expect(endpoints).toEqual([a, b]);
  expect(gatewayForRoom('room', [])).toBeUndefined();
  const seen = new Set();
  for (let i = 0; i < 100; i++) {
    const room = 'abccba00-1212-4040-baba-' + String(i).padStart(12, '0');
    const endpoint = gatewayForRoom(room, endpoints);
    seen.add(endpoint);
    expect(gatewayForRoom(room.toUpperCase(), [b, a])).toBe(endpoint);
    expect([endpoint, c]).toContain(gatewayForRoom(room, [a, b, c]));
  }
  expect(seen.size).toBe(2);
});

it('only accepts secure configured gateways and loopback development endpoints', () => {
  expect(studioGateways('ws://127.0.0.1:3000/ws/studio')).toHaveLength(1);
  for (const url of ['ws://example.org/ws/studio', '/ws/studio', 'https://example.org/ws/studio',
    'wss://user@example.org/ws/studio', 'wss://example.org/ws/studio?ticket=x', 'wss://example.org/not-studio']) {
    expect(() => studioGateways(url)).toThrow();
  }
});
