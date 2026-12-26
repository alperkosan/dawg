/** Work that takes more than a moment goes to one worker, shared by every Buğu: fit, swells or place, see public/worklets/bugu/work.js. */
import { openWorkshop } from '../workshop.js';

export const workshop = openWorkshop('/worklets/bugu/bugu.worker.js');

const airs = new Map();
/** The air of a place, made once per sample rate. */
export function airOf(id, rate) {
  const key = `${id}|${rate}`;
  if (!airs.has(key)) {
    const making = workshop.run('place', { id, rate });
    airs.set(key, making);
    making.catch(() => airs.delete(key));
    while (airs.size > 4) airs.delete(airs.keys().next().value);
  }
  return airs.get(key);
}
