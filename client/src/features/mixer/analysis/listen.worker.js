/** Measures away from the studio, which keeps moving meanwhile. Sounds stay here once they were sent. */
import { compareSongs, farness, findPlace } from '../../../lib/listening/compare.js';
import { findGrid, secondOf, stepSeconds, STEPS } from '../../../lib/listening/grid.js';
import { between, dB, powerOf } from '../../../lib/listening/numbers.js';
import { soundMap } from '../../../lib/listening/soundMap.js';

const kept = new Map(); // name -> { channels, rate } ; 'mine' also has `own`: channel id -> sound
const COLUMNS = 1400;

const tasks = {
  keep({ name, sound, own }) { kept.set(name, { ...sound, own: own && new Map(own) }); },
  forget({ name }) { kept.delete(name); },
  grid({ name }) { const { channels, rate } = kept.get(name); return findGrid(channels, rate); },
  place({ mine, theirs }) { return findPlace({ ...kept.get('mine'), ...mine }, { ...kept.get('reference'), ...theirs }); },
  compare({ mine, theirs, channels }) {
    const { own, ...sound } = kept.get('mine'), result = compareSongs({ ...sound, ...mine }, { ...kept.get('reference'), ...theirs }, new Map(channels.filter((id) => own?.has(id)).map((id) => [id, { ...own.get(id), ...mine }])));
    return { ...result, distance: farness(result) };
  },
  /** The picture of some bars, of one channel when `channel` is given. */
  map({ name, channel, grid, bar, bars }) {
    const sound = channel ? kept.get(name).own.get(channel) : kept.get(name), from = secondOf(grid, bar), long = bars * STEPS * stepSeconds(grid);
    return soundMap(sound.channels, sound.rate, { from, to: from + long, step: Math.max(0.005, long / COLUMNS) });
  },
  /** How loud every channel is in a stretch of time and range, the loudest first. */
  who({ from, to, low, high }) {
    const { own } = kept.get('mine');
    return [...own || []].map(([id, { channels, rate }]) => {
      const pad = Math.round(0.1 * rate), a = Math.max(0, Math.round(from * rate) - pad), b = Math.round(to * rate) + pad;
      return { id, level: dB(channels.reduce((sum, c) => sum + powerOf(between(c.subarray(a, b), low, high, rate))(Math.round(from * rate) - a, Math.round(to * rate) - a), 0) / channels.length) };
    }).filter(({ level }) => level > -75).sort((x, y) => y.level - x.level);
  },
};

self.onmessage = ({ data: { id, task, ...given } }) => {
  try {
    const result = tasks[task](given);
    self.postMessage({ id, result }, result?.level instanceof Float32Array ? [result.level.buffer] : []);
  } catch (error) { self.postMessage({ id, error: error.message }); }
};
