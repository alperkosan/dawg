/** What the window of a Transient says. Every number in it was measured. */
import { changeOf, halves } from '@/lib/audio/effects/transient/rules';

export const inWords = (locale) => (value, digits = 1) => Math.abs(value).toLocaleString(locale === 'en' ? 'en' : 'tr', { minimumFractionDigits: 0, maximumFractionDigits: digits });
export const signed = (value, num) => (halves(value) ? ` ${value > 0 ? '+' : '−'}${num(halves(value))} dB` : '');

// Names of drums are said as in English, so their endings do not follow from how they are written
const SAID = { kick: 'in', snare: 'in', hat: 'in', clap: 'in', rim: 'in', ride: 'ın', crash: 'in', tom: 'un', perc: 'ın', shaker: 'ın', conga: 'nın', bongo: 'nun', cowbell: 'in', stick: 'in', bass: 'ın', piano: 'nun', drums: 'ın', loop: 'un', rumble: 'ın', bell: 'in' };
/** "Snare’in": whose. An ending by the rules of Turkish where the name is not known */
export function whose(name, locale) {
  if (locale === 'en') return `${name}’s`;
  const word = name.trim().split(/\s+/).at(-1).toLocaleLowerCase('tr').replace(/[^a-zçğıöşü0-9]/g, '');
  if (SAID[word]) return `${name}’${SAID[word]}`;
  const digit = /[0-9]$/.test(word) ? { 0: 'ın', 1: 'in', 2: 'nin', 3: 'ün', 4: 'ün', 5: 'in', 6: 'nın', 7: 'nin', 8: 'in', 9: 'un' }[word.at(-1)] : null;
  if (digit) return `${name}’${digit}`;
  const vowel = [...word].reverse().find((c) => 'aıoueiöü'.includes(c)) || 'i', ending = { a: 'ın', ı: 'ın', o: 'un', u: 'un', e: 'in', i: 'in', ö: 'ün', ü: 'ün' }[vowel];
  return `${name}’${'aıoueiöü'.includes(word.at(-1)) ? 'n' : ''}${ending}`;
}

const ms = (value) => Math.round(Math.abs(value) / 5) * 5;
/** For a tab: "3 dB sert, 95 ms kısa" */
export function shortly(v, { t, num }) {
  const { hard, tail } = changeOf(v);
  return [hard && t(hard > 0 ? 'transient.tab.harder' : 'transient.tab.softer', { db: num(halves(hard)) }), tail && t(tail > 0 ? 'transient.tab.longer' : 'transient.tab.shorter', { ms: ms(tail) })].filter(Boolean).join(', ');
}
/** The one sentence, in pieces: [{ text, strong }]. Null when nothing has changed. `now`: the hit it no longer runs into */
export function sentence(name, v, { t, num, locale, now = null }) {
  const { hard, tail } = changeOf(v), head = hard ? t(hard > 0 ? 'transient.harder' : 'transient.softer', { db: num(halves(hard)) }) : null, end = tail ? t(tail > 0 ? 'transient.longer' : 'transient.shorter', { ms: ms(tail) }) : null;
  const say = (key, values) => t(key, values).split(/(\*[^*]+\*)/).filter(Boolean).map((text) => (text[0] === '*' ? { text: text.slice(1, -1), strong: true } : { text }));
  if (now) return say(head ? 'transient.say.headAndNow' : 'transient.say.now', { name, head, now });
  if (head && end) return say('transient.say.both', { name, head, end });
  if (head) return say('transient.say.head', { name, head });
  if (end) return say('transient.say.end', { name: whose(name, locale), end });
  return null;
}
