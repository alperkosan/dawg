import { afterEach, expect, it, vi } from 'vitest';
import { clearApiTelemetry, getSnapshot, startApiRequest } from '@/lib/diagnostics/apiTelemetry.js';

afterEach(() => { clearApiTelemetry(); vi.restoreAllMocks(); });

it('a pack being uploaded is not taken for a loop, and a loop still is one', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (let i = 0; i < 50; i++) startApiRequest('POST', '/assets/upload/request');
  expect(getSnapshot().loopAlerts).toEqual([]);
  for (let i = 0; i < 8; i++) startApiRequest('GET', '/projects');
  expect(getSnapshot().loopAlerts).toHaveLength(1);
});
