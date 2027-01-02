import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { translate, useLocaleStore } from '@/store/useLocaleStore';

// The later of two sentences with one name silently replaces the first: the chosen channel was called "{count} channels selected"
it('gives every sentence a name of its own', () => {
  const counts = {}; let language = '';
  for (const line of readFileSync('src/store/useLocaleStore.js', 'utf8').split('\n')) {
    language = line.match(/^ {2}(tr|en): \{/)?.[1] || language;
    const key = line.match(/^ {4}'([^']+)':/)?.[1];
    if (key) counts[`${language} ${key}`] = (counts[`${language} ${key}`] || 0) + 1;
  }
  expect(Object.keys(counts).length).toBeGreaterThan(3000);
  expect(Object.keys(counts).filter((key) => counts[key] > 1)).toEqual([]);
});

it('names the chosen channel, and counts when there are several', () => {
  const { locale: before, setLocale } = useLocaleStore.getState();
  setLocale('en');
  expect(translate('mixer.chosen', { name: 'Kick' })).toBe('Chosen channel: Kick');
  expect(translate('mixer.chosenCount', { count: 3 })).toBe('3 channels selected');
  setLocale(before);
});
