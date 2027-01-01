/**
 * What the master can do about the differences to a reference: a little EQ, a little width, and the loudness.
 * Small on purpose. What is further away than this has its reason in a channel, and is solved there.
 * Pure functions, tried out on the song by referenceStore.js before anything is changed.
 */
import { EQCalculations } from '@/lib/audio/EQCalculations';
import { BANDS, kWeight } from './mixMeasure';
import { compareMix, differences } from './mixCompare';

/** dB at most: a master is shaped with a few dB, and a boost is heard as a fault sooner than a cut. */
export const MOST = { cut: 3, boost: 2, narrower: 6, wider: 3, louder: 9, intoLimiter: 6, quieter: 9 };
/** dB the hits may lose between their top and the loudness */
const PUNCH = 3;
/** Louder than this in the sides no mix is made wider: it would fall apart in mono. dB to the middle */
const WIDE = -4;
/** Less than this in the sides is no stereo that could be turned up */
const NO_SIDES = -24;

/** One filter for every band, as broad as the band */
const FILTERS = {
  sub: { type: 'peaking', frequency: 38, q: 0.9 }, bass: { type: 'peaking', frequency: 85, q: 1.1 },
  warmth: { type: 'peaking', frequency: 175, q: 1.1 }, mud: { type: 'peaking', frequency: 350, q: 1.1 },
  body: { type: 'peaking', frequency: 1000, q: 0.7 }, clarity: { type: 'peaking', frequency: 3200, q: 0.9 },
  bright: { type: 'peaking', frequency: 7000, q: 1.1 }, air: { type: 'highshelf', frequency: 11500, q: 0.71 },
};
const RATE = 44100;
const STEP = 0.5;
const SMALL = 1; // dB, a smaller move is not worth a filter
const SOFT = 0.15; // how dear a dB of EQ is, against a dB of difference
const POINTS = 6; // places in every band at which a filter is looked at

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const round = (v, steps = 10) => Math.round(v * steps) / steps;
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

const PLACES = BANDS.map(({ from, to }) => Array.from({ length: POINTS }, (_, i) => from * (to / from) ** ((i + 0.5) / POINTS)));
const WEIGHTS = PLACES.map((list) => mean(list.map((hz) => kWeight(hz, RATE))));
const shapes = new Map();
/** What one filter does to every band, dB */
function shapeOf(id, gain) {
  const key = `${id}${gain}`;
  if (!shapes.has(key)) {
    const { type, frequency, q } = FILTERS[id], filter = EQCalculations.calculateBiquadCoefficients(type, frequency, gain, q, RATE);
    shapes.set(key, PLACES.map((list) => mean(list.map((hz) => EQCalculations.getFrequencyResponse(filter, hz, RATE).magnitudeDB))));
  }
  return shapes.get(key);
}

/** How the bands of `mix` move against its loudness when these gains are set: { bands, louder } in dB */
export function afterEq(mix, gains) {
  const moved = BANDS.map((_, i) => Object.entries(gains).reduce((sum, [id, gain]) => sum + (gain ? shapeOf(id, gain)[i] : 0), 0));
  const power = (by) => mix.bands.reduce((sum, level, i) => sum + WEIGHTS[i] * 10 ** ((level + by[i]) / 10), 0);
  const louder = 10 * Math.log10(power(moved) / power(BANDS.map(() => 0)));
  return { bands: moved.map((v) => v - louder), louder };
}

/** Gains of the EQ for the bands that are heard to differ: { [band]: dB } */
export function planEq(mine, reference) {
  const off = differences(mine, reference), wanted = compareMix(mine, reference).findings.filter((f) => f.band && mine.bands[BANDS.indexOf(f.band)] > -39).map((f) => f.id);
  const gains = Object.fromEntries(wanted.map((id) => [id, 0]));
  const cost = () => {
    const { bands } = afterEq(mine, gains);
    return BANDS.reduce((sum, { id }, i) => sum + (off[id] + bands[i]) ** 2, 0) + SOFT * Object.values(gains).reduce((sum, g) => sum + g * g, 0);
  };
  for (let round = 0, before = Infinity; round < 12; round++) {
    for (const id of wanted) {
      // Never against what is said about the band: what there is too much of is not turned up
      const [least, most] = off[id] > 0 ? [-MOST.cut, 0] : [0, MOST.boost];
      let best = [Infinity, 0];
      for (let gain = least; gain <= most; gain += STEP) { gains[id] = gain; const now = cost(); if (now < best[0]) best = [now, gain]; }
      [, gains[id]] = best;
    }
    const now = cost();
    if (before - now < 1e-6) break;
    before = now;
  }
  return Object.fromEntries(Object.entries(gains).filter(([, gain]) => Math.abs(gain) >= SMALL));
}

/** dB the sides are turned, 0 for not at all */
export function planWidth(mine, reference) {
  const off = mine.width - reference.width;
  if (Math.abs(off) < 3 || mine.width < NO_SIDES) return 0;
  const most = clamp(WIDE - mine.width, 0, MOST.wider);
  const turn = round(clamp(-0.8 * off, -MOST.narrower, most), 2);
  return Math.abs(turn) >= SMALL ? turn : 0;
}

/** dB the loudness is turned next, from a try. `first`: the mix before any of this, `limited`: a limiter of the user stands behind */
export function planLevel(level, first, tried, reference, limited) {
  const floor = Math.min(first.punch, Math.max(first.punch - PUNCH, reference.punch - 1));
  let next = level + reference.lufs - tried.lufs;
  // Pushed further the hits would lose more than they may
  if (next > Math.max(0, level - 0.5) && tried.punch < floor - 0.3) next = level - (floor - tried.punch);
  return round(clamp(next, -MOST.quieter, limited ? MOST.intoLimiter : MOST.louder));
}

/** One number for how far a mix is from the reference, by what is heard of it */
export const distance = (mine, reference) => Math.sqrt(Object.entries(differences(mine, reference))
  .reduce((sum, [id, off]) => sum + (off / heard(id)) ** 2, 0));
const heard = (id) => ({ loud: 1.5, punch: 2, sub: 4, air: 4 }[id] ?? 3);

// --- As effects of the master ---

const LOUD = new Set(['Limiter', 'Maximizer', 'Clipper']);
const gainOf = (level) => Math.round(1000 * 10 ** (level / 20)) / 1000;
const isOn = (fx) => !fx.bypass;
/** Effects this put on the master, in a project that was saved meanwhile too. `reference` says which of them it is. */
export const isOurs = (fx) => Boolean(fx.reference);
/** Where it belongs: in front of what holds the tops at the end of the chain. */
function placeIn(chain) {
  let at = chain.length;
  while (at > 0 && (LOUD.has(chain[at - 1].type) || !isOn(chain[at - 1]))) at--;
  return chain.slice(at).some((fx) => LOUD.has(fx.type) && isOn(fx)) ? at : chain.length;
}
export const isLimited = (chain) => chain.slice(placeIn(chain)).some((fx) => LOUD.has(fx.type) && isOn(fx));

/**
 * The chain of the master with the correction in it. Effects of the user stay as they are and in their order.
 * @param {object[]} chain without ours
 * @param {{ eq: object, width: number, level: number, limiter: boolean }} plan
 * @param {(type: string, role: string) => { id: string, settings: object }} make a new one, or the one that is there
 */
export function withFix(chain, { eq, width, level, limiter }, make) {
  const at = placeIn(chain), own = [], tail = [], limited = isLimited(chain), fx = (role, type, settings) => { const { id, settings: start } = make(type, role); return { id, type, settings: { ...start, ...settings }, bypass: false, reference: role }; };
  // Turned up it goes into the limiter. Turned down it comes behind it: with less to hold the limiter would let the hits stick out
  const hold = !limited && limiter, trim = limited && level < 0, output = hold || trim ? 1 : gainOf(level);
  if (Object.keys(eq).length || output !== 1) {
    const bands = Object.entries(eq).map(([id, gain]) => ({ id: `reference-${id}`, ...FILTERS[id], gain, active: true }));
    own.push(fx('eq', 'MultiBandEQ', { bands, wet: 1, output }));
  }
  if (width) { const side = Math.round(100 * (10 ** (width / 20) - 1)); own.push(fx('width', 'Imager', { split: 1, band1Freq: 200, band1Width: 0, band2Width: side, band3Width: side, band4Width: side })); } // the bass stays where it is
  if (trim) tail.push(fx('trim', 'MultiBandEQ', { bands: [], wet: 1, output: gainOf(level) }));
  if (hold) tail.push(fx('limiter', 'Limiter', { gain: level, placed: true }));
  return [...chain.slice(0, at), ...own, ...chain.slice(at), ...tail];
}

/** What was done, for the window: [{ id, amount }] in dB */
export const movesOf = ({ eq, width, level }) => [
  ...Object.entries(eq).map(([id, amount]) => ({ id, amount })),
  ...(width ? [{ id: 'width', amount: width }] : []),
  ...(Math.abs(level) >= 0.5 ? [{ id: 'loud', amount: level }] : []),
];
