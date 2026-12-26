import { describe, it, expect } from 'vitest';
import { ARRANGEMENT_TEXTS as TEXTS, arrangementTexts } from '@/features/arrangement_v2/arrangementTexts';
import { useLocaleStore } from '@/store/useLocaleStore';

/** Every text with its path and kind: 'hud.copied:function' */
const paths = (node, at = '') => (node && typeof node === 'object'
  ? Object.entries(node).flatMap(([key, value]) => paths(value, at ? `${at}.${key}` : key))
  : [`${at}:${typeof node}`]);

describe('arrangement texts', () => {
  it('has the same keys in Turkish and English', () => {
    // Hint keys are lists, the rest are named
    expect(paths(TEXTS.tr).sort()).toEqual(paths(TEXTS.en).sort());
  });

  it('writes no long dash or middle dot', () => {
    const written = (node) => (typeof node === 'object' ? Object.values(node).flatMap(written) : [String(node)]);
    expect([...written(TEXTS.tr), ...written(TEXTS.en)].filter((text) => /[—–·•]/.test(text))).toEqual([]);
  });

  it('names whole bars as bars, the rest as beats', () => {
    expect([16, 4, 6, 0.5, 1].map(TEXTS.tr.span)).toEqual(['4 ölçü', '1 ölçü', '6 vuruş', '0,5 vuruş', '1 vuruş']);
    expect([16, 4, 6, 0.5, 1].map(TEXTS.en.span)).toEqual(['4 bars', '1 bar', '6 beats', '0.5 beats', '1 beat']);
  });

  it('follows the language outside components too', () => {
    const before = useLocaleStore.getState().locale;
    useLocaleStore.getState().setLocale('en');
    expect(arrangementTexts().tools.draw).toBe('Draw');
    useLocaleStore.getState().setLocale('tr');
    expect(arrangementTexts().tools.draw).toBe('Çiz');
    useLocaleStore.getState().setLocale(before);
  });
});
