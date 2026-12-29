import { describe, expect, it, vi } from 'vitest';
import { prepareStudioWrite, applyStudioChanges, readStudioDraft } from '@/features/sessions/draftChanges';

const notes = ['patterns', 0, 'data', 'kit'];
const song = () => ({
  patterns: [{ id: 'verse', data: { kit: Array.from({ length: 1500 }, (_, i) =>
    ({ id: 'n' + i, pitch: 36 + (i % 12), velocity: 80, start: i, duration: 1 })) } }],
  metadata: { bpm: 110, key_signature: 'Fm' }, instruments: [{ id: 'kit' }],
  arrangement: { tracks: [], clips: [] }, mixer: { tracks: [] },
});
const target = { id: 'room', epoch: 2, seq: 8 };
const change = { op: 'set', path: ['metadata', 'bpm'], value: 114 };
const delta = { session: target, snapshotDelta: 1, changes: [change] };

describe('session draft transfer', () => {
  it('sends one changed note field, decouples the acknowledged revision and preserves personal settings', () => {
    const original = song();
    const current = structuredClone(original);
    original.workspace = { panel: 'mixer' };
    original.active_pattern_id = 'verse';
    current.patterns[0].data.kit[845].velocity = 30;
    const { payload, projectData } = prepareStudioWrite(original, current, true);
    expect(payload.changes).toEqual([{ op: 'set', path: [...notes, 845, 'velocity'], value: 30 }]);
    expect(JSON.stringify(payload).length * 100).toBeLessThan(JSON.stringify(current).length);
    current.patterns[0].data.kit[845].velocity = 42;
    expect(projectData.patterns[0].data.kit[845].velocity).toBe(30);
    expect(applyStudioChanges(original, payload.changes)).toEqual({
      ...projectData, workspace: original.workspace, active_pattern_id: 'verse',
    });
    expect(original.patterns[0].data.kit[845].velocity).toBe(80);
  });

  it('reconstructs insertions, deletion, reordering and null without losing any neighboring notes', () => {
    const base = song();
    const next = structuredClone(base);
    const list = next.patterns[0].data.kit;
    list.splice(23, 0, { pitch: 48, id: 'new' });
    list[22] = { duration: 1, id: 'n22', pitch: 46, start: 22, velocity: 80 };
    next.metadata.key_signature = undefined;
    next.metadata.scale = null;
    const { payload, projectData } = prepareStudioWrite(base, next, true);
    expect(payload.changes).toContainEqual({ op: 'splice', path: notes, start: 23, deleteCount: 0, items: [list[23]] });
    expect(payload.changes).toContainEqual({ op: 'remove', path: ['metadata', 'key_signature'] });
    expect(applyStudioChanges(base, payload.changes)).toEqual(projectData);
    list.splice(111, 3);
    const shorter = prepareStudioWrite(projectData, next, true);
    expect(applyStudioChanges(projectData, shorter.payload.changes)).toEqual(shorter.projectData);
    [list[0], list[1]] = [list[1], list[0]];
    const reordered = prepareStudioWrite(shorter.projectData, next, true);
    expect(applyStudioChanges(shorter.projectData, reordered.payload.changes)).toEqual(reordered.projectData);
  });

  it('keeps the complete write for legacy peers, absent bases, expensive or oversized changes', () => {
    const base = song();
    const next = structuredClone(base);
    next.metadata.bpm = 96;
    expect(prepareStudioWrite(base, next, false).payload.projectData).toEqual(next);
    expect(prepareStudioWrite(null, next, true).payload.projectData).toEqual(next);
    for (const note of next.patterns[0].data.kit) note.velocity++;
    expect(prepareStudioWrite(base, next, true).payload.projectData).toEqual(next);
    expect(prepareStudioWrite(base, { ...base, name: 'ş'.repeat(131072) }, true).payload.changes).toBeUndefined();
    expect(prepareStudioWrite({ a: 1 }, { a: 2 }, true).payload.projectData).toEqual({ a: 2 });
  });

  it('requests only a matching next revision, supports full server replies and handles skipped notifications', async () => {
    const base = song();
    const full = { session: target, projectData: base };
    const request = vi.fn().mockResolvedValueOnce(delta).mockResolvedValue(full);
    const got = await readStudioDraft(request, () => target, base, 2, 7, true);
    expect(got.projectData.metadata.bpm).toBe(114);
    expect(request).toHaveBeenCalledWith('?fromSeq=7&fromEpoch=2');
    expect(await readStudioDraft(request, () => target, base, 2, 7, true)).toBe(full);
    await readStudioDraft(request, () => target, base, 2, 6, true);
    await readStudioDraft(request, () => target, base, 1, 7, true);
    await readStudioDraft(request, () => target, base, 2, 7, false);
    await readStudioDraft(request, () => target, null, 2, 7, true);
    expect(request.mock.calls.slice(2)).toEqual([[''], [''], [''], ['']]);
  });

  it('retries a full read if a delta is malformed or races a newer revision', async () => {
    const base = song();
    const full = { session: target, projectData: base };
    for (const changes of [[], [null], [change, change], [{ ...change, path: ['__proto__', 'bad'] }],
      [{ ...change, path: ['workspace'] }], [{ ...change, path: ['patterns', 2000] }],
      [{ op: 'splice', path: notes, start: 2000, deleteCount: 1, items: [] }]]) {
      const request = vi.fn().mockResolvedValueOnce({ ...delta, changes }).mockResolvedValue(full);
      expect(await readStudioDraft(request, () => target, base, 2, 7, true)).toBe(full);
      expect(request.mock.calls).toEqual([['?fromSeq=7&fromEpoch=2'], ['']]);
    }
    const request = vi.fn().mockResolvedValueOnce(delta).mockResolvedValue(full);
    const current = vi.fn().mockReturnValueOnce(target).mockReturnValue({ ...target, seq: 9 });
    expect(await readStudioDraft(request, current, base, 2, 7, true)).toBe(full);
    expect(base.metadata.bpm).toBe(110);
    expect(Object.hasOwn(Object.prototype, 'bad')).toBe(false);
  });
});
