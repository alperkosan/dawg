import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PresetMenu } from '@/components/plugins/kit/Faceplate';
import { deletePreset, listPresets, renamePreset, savePreset } from '@/services/instrumentPresets';
import { PresetManager } from '@/services/PresetManager';
import { useLocaleStore } from '@/store/useLocaleStore';

beforeEach(() => { localStorage.clear(); useLocaleStore.setState({ locale: 'en' }); });
afterEach(() => { cleanup(); localStorage.clear(); });

it('a sound of an instrument gets another name and stays the same sound; a taken name gets a number', () => {
  const warm = savePreset('zenith', 'Warm', { a: 1 }), cold = savePreset('zenith', 'Cold', { a: 2 });
  const own = () => listPresets('zenith').user.map((p) => [p.id === warm.id ? 'warm' : 'cold', p.name]);
  renamePreset('zenith', warm.id, 'Soft');
  expect(own()).toEqual([['warm', 'Soft'], ['cold', 'Cold']]);
  renamePreset('zenith', warm.id, 'Cold');
  expect(own()).toEqual([['warm', 'Cold 2'], ['cold', 'Cold']]);
  renamePreset('zenith', warm.id, 'Cold 2');
  expect(own()[0][1]).toBe('Cold 2');
  deletePreset('zenith', cold.id);
  expect(own()).toHaveLength(1);
});

it('a preset of an effect keeps its settings; one from the community or the factory is not touched', async () => {
  const manager = new PresetManager('Saturator', 'x', [{ id: 'f', name: 'Factory', settings: {} }]);
  manager.currentSettings = { drive: 0.4 };
  const mine = await manager.savePreset('Mine');
  localStorage.setItem('downloaded_presets', JSON.stringify([{ id: 'd', name: 'Theirs', engineType: 'Saturator', presetType: 'effect', presetData: {} }]));
  expect(['Saturator', 'Saturator', 'Clipper'].map((type, i) => manager.storage.rename(type, [mine.id, 'd', mine.id][i], 'New'))).toEqual([true, false, false]);
  expect(manager.getUserPresets().map((p) => [p.name, p.settings])).toEqual([['New', { drive: 0.4 }], ['Theirs', {}]]);
});

it('is written in the list; a click outside keeps it, Escape leaves the menu open', () => {
  const rename = vi.fn(), load = vi.fn(), closed = vi.fn();
  const Window = () => {
    const [anchor, setAnchor] = useState(null);
    const p = { loadPreset: load, renamePreset: rename, presets: { factory: [{ id: 'f', name: 'Plain' }], user: [{ id: 'm', name: 'Mine' }, { id: 'd', name: 'Theirs', isDownloaded: true }] } };
    return <><button ref={setAnchor}>open</button><p>outside</p>{anchor && <PresetMenu p={p} anchor={anchor} onClose={closed} />}</>;
  };
  render(<Window />);
  expect(screen.getAllByRole('button', { name: /^Rename: / }).map((b) => b.title)).toEqual(['Rename: Mine']);
  const write = (text) => { fireEvent.click(screen.getByRole('button', { name: 'Rename: Mine' })); const field = document.querySelector('.fp-menu__rename'); fireEvent.change(field, { target: { value: text } }); return field; };
  fireEvent.keyDown(write('No'), { key: 'Escape' });
  expect([rename.mock.calls.length, closed.mock.calls.length]).toEqual([0, 0]);
  fireEvent.keyDown(write('One'), { key: 'Enter' });
  write('Two').focus();
  fireEvent.pointerDown(screen.getByText('outside'));
  expect(rename.mock.calls).toEqual([['m', 'One'], ['m', 'Two']]);
  expect([closed.mock.calls.length, load.mock.calls.length]).toEqual([1, 0]);
});
