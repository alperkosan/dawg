import { describe, expect, it } from 'vitest';
import { panelDefinitions, panelRegistry } from '@/config/panelConfig';

describe('workspace panels', () => {
  it('has a window definition for every registered component and vice versa', () => {
    expect(Object.keys(panelRegistry).sort()).toEqual(Object.keys(panelDefinitions).sort());
  });
});
