/**
 * The dials of Buğu that a song can turn while it plays: those the processor glides to. The others change how long a breath
 * is, which phrases get one, or the speed, and all of that is made in advance.
 */
import { PARTS } from '@/components/plugins/bugu/parts';
import { addEdit, resolve, withMine } from './sounds.js';

const MADE = new Set(['breath.length', 'breath.often', 'motion.speed']);
// Just above where an engine comes in: it stays in, silent, instead of coming and going with the curve
const IN = { 'colour.heat': 0.011, 'colour.dirt': 0.02 };

const WRITE = new Map(PARTS.flatMap(([part, dials]) => dials.map(([key, , , , write]) => [`${part}.${key}`, write])).filter(([id]) => !MADE.has(id)));

export const turnsWithSong = (id) => id === 'distance' || WRITE.has(id);

/** The sound with dials where the song has them: { distance, 'colour.heat', … }. It keeps its key, as its breaths stay. */
export function turned(settings, dials) {
  let next = settings;
  for (const [id, value] of Object.entries(dials)) {
    if (id === 'distance') next = { ...next, ...withMine(next, { distance: value }) };
    else if (WRITE.has(id)) next = { ...next, ...addEdit(next, WRITE.get(id)(Math.max(value, IN[id] ?? -Infinity))) };
  }
  return { ...resolve(next), key: resolve(settings).key };
}
