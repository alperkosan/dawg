import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { reportMissingSounds } from '@/lib/project/missingSounds.js';
import { setToastHandler } from '@/services/api.js';
import { useLocaleStore } from '@/store/useLocaleStore';

const toasts = [];
beforeEach(() => { toasts.length = 0; setToastHandler((...a) => toasts.push(a)); useLocaleStore.setState({ locale: 'en' }); });
afterEach(() => setToastHandler(null));

describe('sounds that could not be loaded with a project', () => {
  it('are named once', () => {
    reportMissingSounds(['Vocal', 'Vocal', 'Kick']);
    expect(toasts).toHaveLength(1);
    expect(toasts[0][0]).toMatch(/Vocal, Kick/);
    expect(toasts[0][1]).toBe('warning');
  });
  it('are shortened when there are many', () => {
    reportMissingSounds(['a', 'b', 'c', 'd', 'e']);
    expect(toasts[0][0]).toMatch(/a, b, c \+2/);
  });
  it('are not named again by the instrument that is made a moment later', () => {
    reportMissingSounds(['Rhodes']);
    reportMissingSounds(['Rhodes', 'Piano']);
    expect(toasts.map(([text]) => text.match(/: ([^.]+)\./)[1])).toEqual(['Rhodes', 'Piano']);
  });
  it('say nothing when all is well', () => {
    reportMissingSounds([]);
    expect(toasts).toHaveLength(0);
  });
});
