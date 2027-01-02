/** What one drum hit is made of: how strong every range is, from before the hit until it has died away. */
import { between, clamp, dB, median, piece, powerOf, spread } from './numbers.js';
import { tonesIn } from './tones.js';

export const RANGES = [[30, 60], [60, 120], [120, 250], [250, 500], [500, 1000], [1000, 2000], [2000, 4000], [4000, 8000], [8000, 16000]];
export const MOMENTS = [-10, 0, 3, 6, 10, 15, 20, 30, 45, 60, 80, 100, 130, 170, 220, 280, 350];
const BEFORE = 0.15, AFTER = 0.55;

/**
 * How many ms after each of these times the strongest hit near it really begins, null where nothing does. Not where the first trace
 * of it is, which a louder hit has earlier, but where it comes within 9 dB of its top.
 */
export function attacks(mono, rate, times, { reach = 40, ranges = [400, 9000] } = {}) {
  return times.map((time) => {
    const lead = Math.round(0.1 * rate), x = piece(mono, Math.round(time * rate) - lead, Math.round(0.25 * rate)), power = powerOf(between(x, ...ranges, rate));
    const at = (ms, long = 2) => power(lead + (ms / 1000) * rate, lead + ((ms + long) / 1000) * rate);
    let best = [0, null];
    for (let ms = -reach; ms <= reach; ms += 0.5) { const before = at(ms - 6, 6), after = at(ms, 6), rise = Math.sqrt(after) - Math.sqrt(before); if (rise > best[0] && after > 3 * before && dB(after) > -70) best = [rise, ms]; }
    if (best[1] === null) return null;
    let top = 0;
    for (let ms = best[1] - 4; ms < best[1] + 10; ms += 0.5) top = Math.max(top, at(ms));
    for (let ms = best[1] - 6; ; ms += 0.25) if (at(ms) >= top / 8) return ms + 1;
  });
}

/**
 * @param {number[]} times where the same drum is hit, in seconds
 * @returns the median of all hits: `level[range][moment]` in dB, `strays[range]` how much the tops of the hits differ, `width` dB of
 *   the sides against the middle, `late` ms after the given times and `hand` how much that differs, `tones` that ring in it
 */
export function hitShape(channels, rate, times, { ranges = RANGES, moments = MOMENTS } = {}) {
  const inside = times.filter((t) => t >= 0 && t + 0.05 < channels[0].length / rate), lead = Math.round(BEFORE * rate), length = Math.round((BEFORE + AFTER) * rate);
  if (!inside.length) return null;
  const sides = channels.length > 1 && channels[1] !== channels[0];
  const cut = inside.map((t) => channels.map((c) => piece(c, Math.round(t * rate) - lead, length)));
  const mono = cut.map(([l, r = l]) => l.map((v, i) => (v + r[i]) / 2));
  const late = attacks(mono.length > 1 ? joined(mono) : mono[0], rate, mono.map((_, i) => (i * length + lead) / rate)).filter((v) => v !== null);
  const level = [], strays = [];
  for (const [low, high] of ranges) {
    const wide = rate * Math.max(0.004, 0.8 / low), each = cut.map((pair) => {
      const powers = pair.map((x) => powerOf(between(x, low, high, rate)));
      return moments.map((ms) => { const at = lead + (ms / 1000) * rate; return dB(powers.reduce((sum, p) => sum + p(at - wide / 2, at + wide / 2), 0) / powers.length); });
    });
    level.push(moments.map((_, m) => median(each.map((hit) => hit[m]))));
    strays.push(spread(each.map((hit) => Math.max(...hit))));
  }
  const width = sides ? median(cut.map(([l, r]) => { let m = 0, s = 0; for (let i = lead; i < lead + 0.15 * rate; i++) { m += (l[i] + r[i]) ** 2; s += (l[i] - r[i]) ** 2; } return clamp(dB(s) - dB(m), -60, 60); })) : -60;
  const loudest = mono[cut.length >> 1];
  return { count: inside.length, ranges, moments, level, strays, width, late: late.length ? median(late) : null, hand: late.length ? spread(late) : null, tones: tonesIn([loudest], rate, BEFORE + 0.03, BEFORE + 0.13, { count: 6 }) };
}

function joined(list) {
  const out = new Float32Array(list.reduce((sum, x) => sum + x.length, 0));
  let at = 0; for (const x of list) { out.set(x, at); at += x.length; }
  return out;
}
