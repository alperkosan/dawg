/** Turns two measurements into what is worth changing, the most noticeable first. */
import { BANDS } from './mixMeasure.js';

/** Differences smaller than this are not heard as one, in dB. */
const HEARD = { loud: 1.5, width: 3, punch: 2, sub: 4, air: 4 };
const heardFrom = (id) => HEARD[id] ?? 3;

/** How far the mix is from the reference, in dB; above 0 is more than the reference has. */
export function differences(mine, reference) {
  return {
    loud: mine.lufs - reference.lufs,
    width: mine.width - reference.width,
    punch: mine.punch - reference.punch,
    ...Object.fromEntries(BANDS.map(({ id }, i) => [id, mine.bands[i] - reference.bands[i]])),
  };
}

export const isSilent = (part) => part.lufs <= -60;

export function compareMix(mine, reference) {
  const all = Object.entries(differences(mine, reference))
    .map(([id, amount]) => ({ id, amount, weight: Math.abs(amount) / heardFrom(id), band: BANDS.find((b) => b.id === id) || null }));
  return {
    findings: all.filter((f) => f.weight >= 1).sort((a, b) => b.weight - a.weight),
    matches: all.filter((f) => f.weight < 1).map((f) => f.id),
  };
}
