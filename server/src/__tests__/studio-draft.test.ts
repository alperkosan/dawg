import { describe, expect, it } from 'vitest';
import { applyDraftChanges, encodeStudioDraft, parseDraftChanges } from '../services/studioDraft.js';

const draft = {
  patterns: [{ id: 'p', data: { kit: [{ id: 'n1', velocity: 0.5 }, { id: 'n2' }] } }],
  instruments: [{ id: 'kit' }], arrangement: { clips: [], tracks: [] },
  mixer: { tracks: [] }, metadata: { bpm: 90, old: true },
};
const notes = ['patterns', 0, 'data', 'kit'];
const apply = (changes: unknown[]) => applyDraftChanges(draft, parseDraftChanges(changes));
const set = (path: unknown[], value: unknown) => ({ op: 'set', path, value });
const splice = { op: 'splice', path: notes, start: 1, deleteCount: 0, items: [{ id: 'hit' }] };

describe('studio draft changes', () => {
  it('reconstructs the full revision without touching the previous contribution baseline', () => {
    const before = structuredClone(draft);
    expect(apply([splice, { op: 'remove', path: ['metadata', 'old'] }, set(['metadata', 'bpm'], 120)]))
      .toEqual({ ...draft, metadata: { bpm: 120 }, patterns: [{ id: 'p', data: { kit: [draft.patterns[0].data.kit[0], { id: 'hit' }, { id: 'n2' }] } }] });
    expect(apply([set([...notes, 0, 'velocity'], 0.88)]).patterns[0]).toMatchObject({ data: { kit: [{ id: 'n1', velocity: 0.88 }, { id: 'n2' }] } });
    expect(draft).toEqual(before);
  });

  it('rejects overlapping writes in either order and out-of-range array operations', () => {
    const velocity = set([...notes, 0, 'velocity'], 0.3);
    for (const ops of [[splice, velocity], [velocity, splice], [velocity, velocity],
      [{ ...splice, start: 3 }], [{ ...splice, deleteCount: 2 }],
      [set([...notes, 2], {})], [set([...notes, '0'], {})], [set([...notes, 'length'], 1)],
      [{ op: 'remove', path: [...notes, 0] }], [set(['missing', 'name'], 0)]]) {
      expect(() => apply(ops)).toThrow('Invalid draft change');
    }
  });

  it('refuses private and prototype paths and validates the reconstructed schema', () => {
    for (const path of [[], ['metadata', 'constructor'], ['__proto__', 'polluted'], ['prototype'],
      ['active_pattern_id'], ['workspace', 'viewMode'], ['collaborators'], Array(17).fill('a')]) {
      expect(() => apply([set(path, true)])).toThrow('Invalid draft change');
    }
    expect(() => apply([set(['metadata', 'bpm'], 0)])).toThrow();
    expect(() => apply([{ op: 'remove', path: ['arrangement'] }])).toThrow();
    expect(() => apply([{ op: 'set', path: ['patterns'] }])).toThrow();
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });

  it('bounds both work per request and the final UTF-8 size', () => {
    expect(() => parseDraftChanges([])).toThrow();
    expect(() => parseDraftChanges(Array(129).fill(splice))).toThrow();
    expect(() => parseDraftChanges([set(['title'], 'ş'.repeat(131072))])).toThrow('Draft changes too large');
    expect(() => encodeStudioDraft({ value: 'ü'.repeat(5 * 1024 * 1024) })).toThrow('Draft too large');
  });
});
