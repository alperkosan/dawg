/** What a record does to the sound, said from what is heard. */
import { homeOf } from '@/lib/audio/effects/crate/discs';

const word = (value, list) => list.find(([below]) => value < below)?.[1] ?? null;
const same = (settings, start) => (settings.age === undefined || Math.abs(settings.age - start.home) < 0.004) && !settings.hand && !settings.fine && !settings.off && settings.rpm === start.disc.rpm && settings.wet === 1;

/** A sentence as [key], or words to be put together: a record as it is has its own. */
export function wordsFor(settings, { raw, start }) {
  if (start.disc && same(settings, start) && start.home === homeOf(start.disc)) return { line: `crate.does.${start.disc.id}` };
  const much = raw.wet, drift = Math.max(raw.wow, raw.flutter) * much;
  const list = [
    word(Math.max(raw.wear, raw.dark ? 0.6 : 0) * much, [[0.06, null], [0.24, 'bright'], [0.38, 'softer'], [0.56, 'soft'], [9, 'dull']]),
    raw.flutter * much > 0.85 ? 'slows' : word(drift, [[0.08, null], [0.5, 'driftLittle'], [0.75, 'drift'], [9, 'driftMuch']]),
    settings.off?.dust ? 'noDust' : raw.hiss > raw.crackle && raw.hiss * much > 0.2 ? 'hiss' : word(raw.crackle * much, [[0.08, null], [0.44, 'dustLittle'], [0.64, 'dust'], [9, 'dustMuch']]),
  ].filter(Boolean);
  return list.some((w) => !['bright', 'noDust'].includes(w)) ? { list: list.map((w) => `crate.w.${w}`) } : { line: 'crate.clean' };
}

export function sentence(words, t, locale) {
  if (words.line) return t(words.line);
  const text = words.list.map((key) => t(key)).join(', ');
  return text[0].toLocaleUpperCase(locale) + text.slice(1);
}
