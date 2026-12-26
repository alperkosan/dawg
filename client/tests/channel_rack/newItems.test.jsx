import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import InstrumentPicker from '@/features/channel_rack/InstrumentPicker';
import { EffectsRack } from '@/features/mixer/components/EffectsRack';
import { useLocaleStore } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';

let kept;
beforeEach(() => {
  kept = {};
  vi.stubGlobal('localStorage', { getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = String(v); }, removeItem: (k) => { delete kept[k]; } });
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-27') });
  Element.prototype.scrollIntoView = vi.fn();
  useLocaleStore.setState({ locale: 'tr' });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const picker = () => render(<InstrumentPicker onSelectInstrument={vi.fn()} onClose={vi.fn()} />);
const sound = (name) => screen.getByText(name, { selector: '[role=option] span' }).closest('[role=option]');
const marked = (el) => Boolean(el.querySelector('.new-mark'));

it('marks what came lately, until it has been tried', () => {
  picker();
  expect(marked(sound('Electric Guitar'))).toBe(true);
  expect(marked(sound('Dusty Boom Bap'))).toBe(true);
  expect(marked(sound('Grand Piano'))).toBe(false);
  fireEvent.doubleClick(sound('Electric Guitar').querySelector('[data-role=sound]'));
  expect(marked(sound('Electric Guitar'))).toBe(false);
  cleanup();
  picker();
  expect(marked(sound('Electric Guitar'))).toBe(false);
  expect(marked(sound('Distorted Guitar'))).toBe(true);
});

it('stops calling anything new after a month', () => {
  vi.setSystemTime(new Date('2027-02-01'));
  const { container } = picker();
  expect(container.querySelectorAll('.new-mark')).toHaveLength(0);
});

it('marks a new effect until it is on a channel', () => {
  useMixerStore.setState({ handleMixerEffectAdd: vi.fn() });
  render(<DndProvider backend={HTML5Backend}><EffectsRack track={{ id: 't', type: 'track', name: 'M', insertEffects: [] }} /></DndProvider>);
  const open = () => fireEvent.click(screen.getAllByTitle('Efekt Ekle')[0]);
  open();
  const row = () => screen.getByText('Crate').closest('button');
  expect(marked(row())).toBe(true);
  expect(marked(screen.getByText('Chrono').closest('button'))).toBe(false);
  fireEvent.click(row());
  open();
  expect(marked(row())).toBe(false);
});
