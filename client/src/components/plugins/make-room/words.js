/** From measurements to sentences: [key, values] of the locale store. No terms: what happens, and what to do about it. */
export const GOAL = 6.5; // dB the head of a kick stands above the bass

const half = (v, locale) => (Math.round(v * 2) / 2).toLocaleString(locale);
const cents = (v, locale) => (Math.round(v * 100) / 100).toLocaleString(locale);
const NOTHING = ['silent', 'alone', 'same', 'apart'];
/** Why there is nothing to do here, before the solver was even asked. */
export const REASONS = ['listening', 'empty', 'frozen', 'only808', 'together', 'mixed', 'alone', 'master', 'failed'];

/** What is wrong with this sound if nothing is done? */
export function trouble(found) {
  const { state, settings } = found;
  if (NOTHING.includes(state)) return `room.none.${state}`;
  if (state === 'against' || state === 'fades' || state === 'ring' || state === 'quiet') return `room.trouble.${state}`;
  if (state === 'room') return settings.align ? 'room.trouble.both' : 'room.trouble.room';
  return 'room.trouble.none';
}

/**
 * What the window says: { title, text: [], offer }. offer: { does, title, note }, one thing to press.
 * found: the solver's answer; heard: what the settings make of it right now, or null; settings; own: moved by hand;
 * can: { shorten, change }: what this kick channel allows; often: seconds between two close hits; before: the effect is not heard;
 * changed: something on a channel was changed from here; compressor: another one is pushed down by the same kick.
 */
export function wordsFor({ found, heard, settings, own, can, often, before, changed, compressor, locale }) {
  const s1 = (v) => half(v, locale), sn = (v) => cents(v, locale);
  if (before) return { title: [trouble(found)], text: [['room.beforeText']] };
  if (NOTHING.includes(found.state)) return { title: [`room.none.${found.state}`], text: [[`room.noneText.${found.state}`]] };
  const { advice, facts } = found, { depth } = settings, tail = heard ? heard.tail : facts.rings, over = heard ? heard.over : facts.reached, values = { depth: s1(depth), back: sn(settings.back) };
  if (compressor) return { title: ['room.compressor'], text: [['room.compressorText']], offer: { does: 'compressor', title: ['room.compressorOff'], note: ['room.note.compressor'] } };
  const shorten = advice.shorten && can.shorten ? { does: 'shorten', title: ['room.shorten'], note: ['room.note.kick'] } : null;
  const fader = advice.raise ? { does: 'fader', by: advice.raise.by, title: ['room.raise', { by: s1(advice.raise.by) }] } : advice.lower ? { does: 'fader', by: -advice.lower.by, title: ['room.lower', { by: s1(advice.lower.by) }] } : null;
  if (fader) fader.note = ['room.note.bass'];
  if (advice.flip) return { title: ['room.trouble.against'], text: [['room.flipText', { lost: s1(advice.flip.lost) }]], offer: { does: 'flip', title: ['room.flip'], note: ['room.note.flip'] } };
  if (own) {
    if (depth > 0 && settings.back > 0.92 * often) return { title: ['room.own.late'], text: [['room.own.lateText']] };
    if (over < GOAL - 1.5 && depth > 0 && (depth > 15 || settings.back < 0.75 * found.settings.back)) return { title: ['room.own.above'], text: [['room.own.fastText']] };
    if (over < GOAL - 1.5) return { title: ['room.own.above'], text: [['room.own.moreText', { by: s1(Math.max(1, GOAL - over)) }]] };
    if (depth > found.settings.depth + 4 && over > GOAL + 1.5) return { title: ['room.own.much'], text: [['room.own.muchText']] };
    if (depth > 0 && tail > Math.max(1.5, facts.rings) + 1 && settings.back > found.settings.back + 0.04) return { title: ['room.own.slow'], text: [['room.own.slowText']] };
  }
  const turned = settings.align ? ['room.turned', { hits: Math.max(1, Math.round(facts.eaten * facts.both)) }] : null, list = (...l) => l.filter(Boolean);
  if (found.state === 'ring' && shorten) return { title: ['room.trouble.ring'], text: list(['room.ringText'], turned), offer: shorten };
  if (found.state === 'ring' && advice.shorten && depth === 0) return { title: ['room.trouble.ring'], text: list(['room.ringNoSampler'], turned) };
  if (advice.raise) return { title: ['room.quiet', { by: s1(advice.raise.by) }], text: [['room.quietText']], offer: fader };
  if (depth === 0 && settings.align) return { title: [changed ? 'room.good' : 'room.evened'], text: [['room.evenedText', { hits: Math.max(1, Math.round(facts.eaten * facts.both)), all: facts.both }]], offer: shorten };
  if (depth === 0 && changed) return { title: ['room.good'], text: [['room.goodText']] };
  if (depth === 0) return { title: ['room.fine'], text: [['room.fineText', { over: s1(over) }]] };
  const does = ['room.does', values], first = !own && !changed ? ['room.made'] : null;
  if (fader) return { title: ['room.stillLoud'], text: list(does, turned), offer: fader };
  if (shorten) return { title: first || ['room.stillLong'], text: list(does, turned || ['room.shorterText']), offer: shorten };
  return { title: first || ['room.good'], text: list(does, turned || ['room.trebleText']) };
}

/** The handle in numbers. */
export const handleWords = ({ depth, back }, locale) => (depth > 0 ? ['room.value', { depth: half(depth, locale), back: cents(back, locale) }] : ['room.valueNone']);
