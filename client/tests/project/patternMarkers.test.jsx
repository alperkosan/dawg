import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { neighbourMarker, newMarker, patternMarkers, savedMarkers } from '@/lib/utils/markers';
import { tagAt, tagWidth } from '@/lib/rendering/markerTag';
import { MarkerEditor } from '@/components/timeline/MarkerEditor';
import { arrangementTexts } from '@/features/arrangement_v2/arrangementTexts';
import { useArrangementStore } from '@/store/useArrangementStore';

const store = () => useArrangementStore.getState();
const of = (id) => patternMarkers(store().patterns[id]);
const pattern = (id) => ({ id, name: id, data: {}, length: 64, settings: { length: 64, quantization: '16n' } });

describe('the markers of a pattern', () => {
  beforeEach(() => {
    useArrangementStore.setState({ patterns: { 'pattern-1': pattern('pattern-1'), 'pattern-2': pattern('pattern-2') }, patternOrder: ['pattern-1', 'pattern-2'], activePatternId: 'pattern-1', nextPatternNumber: 3 });
  });

  it('stand in order, and are saved and opened with their pattern', () => {
    store().setPatternMarkers('pattern-1', [newMarker(32, 'B'), newMarker(16, 'A', '#22c55e')]);
    store().setPatternLoop('pattern-1', { start: 0, end: 8 });
    const saved = JSON.parse(JSON.stringify(ProjectSerializer.serializePatterns(store())));
    useArrangementStore.setState({ patterns: {}, patternOrder: [], activePatternId: null });
    ProjectSerializer.deserializePatterns(saved);
    expect(of('pattern-1').map((m) => [m.time, m.label, m.color])).toEqual([[16, 'A', '#22c55e'], [32, 'B', '#8b5cf6']]);
    expect(of('pattern-2')).toHaveLength(0);
    expect(store().duplicatePattern('pattern-1')).toBeTruthy();
    expect(of('pattern-3')).toHaveLength(2);
  });

  it('leave no trace when the last one is removed', () => {
    const before = JSON.stringify(ProjectSerializer.serializePatterns(store()));
    store().setPatternMarkers('pattern-1', [newMarker(16, 'A')]);
    expect(JSON.stringify(ProjectSerializer.serializePatterns(store()))).not.toBe(before);
    store().setPatternMarkers('pattern-1', []);
    expect(JSON.stringify(ProjectSerializer.serializePatterns(store()))).toBe(before);
  });

  it('are left out of a saved file where they make no sense', () => {
    expect(savedMarkers({ settings: { markers: [{ id: 'a', time: 'x' }, null, { time: 4 }, { id: 'b', time: -1 }] } })).toBeUndefined();
    expect(savedMarkers({ settings: { markers: 'x' } })).toBeUndefined();
  });

  it('are gone through one by one, round and round', () => {
    const [a, b] = [newMarker(16, 'A'), newMarker(32, 'B')];
    expect(neighbourMarker([b, a], 0, true)).toBe(a);
    expect(neighbourMarker([b, a], 16, true)).toBe(b);
    expect(neighbourMarker([b, a], 40, true)).toBe(a);
    expect(neighbourMarker([b, a], 16, false)).toBe(b);
    expect(neighbourMarker([], 0, true)).toBeUndefined();
  });
});

it('a tag is caught where it is drawn, and leaves the ruler below it free', () => {
  const marker = newMarker(10, 'Chorus');
  const at = (x, y) => tagAt([marker], x, y, (m) => m.time * 10, 'Marker');
  expect(at(100 + tagWidth('Chorus') / 2, 10)).toBe(marker);
  expect(at(100 + tagWidth('Chorus') + 8, 10)).toBeNull();
  expect(at(100, 26)).toBeNull();
});

describe('naming a marker', () => {
  afterEach(cleanup);
  const open = () => {
    const calls = { onChange: vi.fn(), onJump: vi.fn(), onRemove: vi.fn(), onClose: vi.fn() };
    const { baseElement } = render(<MarkerEditor marker={newMarker(0, 'Old')} at={{ x: 0, y: 0 }} place="1:1" texts={arrangementTexts()} {...calls} />);
    const input = baseElement.querySelector('.marker-editor input');
    fireEvent.change(input, { target: { value: ' New ' } });
    return { ...calls, input };
  };

  it('takes the press that closes it for itself on a drawing, not on a button', () => {
    const pressed = vi.fn();
    document.body.addEventListener('mousedown', pressed);
    for (const [tag, times] of [['canvas', 0], ['button', 1]]) {
      const place = document.body.appendChild(document.createElement(tag));
      const { onClose } = open();
      fireEvent.mouseDown(place);
      expect(onClose).toHaveBeenCalled();
      expect(pressed).toHaveBeenCalledTimes(times);
      place.remove();
      cleanup();
    }
    document.body.removeEventListener('mousedown', pressed);
  });

  it('keeps the name on Enter and on a click elsewhere, not on Escape', () => {
    const entered = open();
    fireEvent.keyDown(entered.input, { key: 'Enter' });
    expect(entered.onChange).toHaveBeenCalledWith({ label: 'New' });
    cleanup();
    const left = open();
    fireEvent.mouseDown(document.body);
    expect(left.onChange).toHaveBeenCalledWith({ label: 'New' });
    expect(left.onClose).toHaveBeenCalled();
    cleanup();
    const escaped = open();
    fireEvent.keyDown(escaped.input, { key: 'Escape' });
    expect(escaped.onChange).not.toHaveBeenCalled();
    expect(escaped.onClose).toHaveBeenCalled();
  });
});
