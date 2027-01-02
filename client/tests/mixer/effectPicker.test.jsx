import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pluginRegistry } from '@/config/pluginConfig';
import { JOBS, PLATES } from '@/components/plugins/kit/plates';
import { EffectIcon } from '@/components/plugins/kit/EffectIcon';
import { EffectsRack } from '@/features/mixer/components/EffectsRack';
import { useLocale, useLocaleStore } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';

const track = { id: 't', type: 'track', name: 'Melody', insertEffects: [{ id: 'fx', type: 'ModernReverb', settings: {} }] };
const Words = ({ keys }) => { const { t } = useLocale(); return keys.map((key) => <i key={key} title={key}>{t(key)}</i>); };
const names = () => screen.queryAllByRole('button').map((b) => b.querySelector('.effects-rack__add-item-name')?.textContent).filter(Boolean);
const search = (text) => { fireEvent.change(screen.getByPlaceholderText(/Efekt ara/), { target: { value: text } }); return names(); };

beforeEach(() => useLocaleStore.setState({ locale: 'tr' }));
afterEach(cleanup);

it.each(['tr', 'en'])('gives every effect a picture, a job and words of its own in %s', (locale) => {
  useLocaleStore.setState({ locale });
  const types = Object.keys(pluginRegistry), pictures = new Set();
  for (const type of types) {
    expect(JOBS, type).toContain(PLATES[type]?.job);
    const { container, unmount } = render(<EffectIcon type={type} />);
    expect(container.querySelector('svg').children.length, type).toBeGreaterThan(0);
    pictures.add(container.querySelector('svg').innerHTML);
    unmount();
  }
  expect(pictures.size).toBe(types.length);
  const keys = [...types.flatMap((type) => [`fxkind.${type}`, `fxdoes.${type}`]), ...JOBS.map((job) => `fxjob.${job}`)];
  render(<Words keys={keys} />);
  for (const key of keys) expect(screen.getByTitle(key).textContent, key).not.toBe(key);
});

it('finds an effect by what it does, by its name and without Turkish letters', () => {
  const add = vi.fn();
  useMixerStore.setState({ handleMixerEffectAdd: add });
  render(<DndProvider backend={HTML5Backend}><EffectsRack track={track} /></DndProvider>);
  expect(within(screen.getByTitle(/salona koyar/)).getByText('Reverb')).toBeTruthy();
  fireEvent.click(screen.getByTitle('Efekt Ekle'));
  expect(names()).toHaveLength(Object.keys(pluginRegistry).length);
  expect(search('yanki')).toEqual(['Delay']);
  expect(search('oda')).toEqual(['Reverb']);
  expect(search('chrono')).toEqual(['Delay']);
  expect(search('compressor')).toEqual(['Kompresör', 'Çok bantlı kompresör']);
  expect(search('bas')).toEqual(['Dalgakıran', '808 / Sub']);
  expect(search('dolgun')).toEqual(['808 / Sub']);
  expect(search('zzz')).toEqual([]);
  search('oda');
  fireEvent.click(screen.getByText('Reverb').closest('button'));
  expect(add).toHaveBeenCalledWith('t', 'ModernReverb');
});
