import { secondOf } from '@/lib/listening/grid';
import { hzOf } from '@/lib/listening/pitch';

export const RATE = 44100;
export const sine = (hz, seconds, level = 0.5) => Float32Array.from({ length: Math.round(RATE * seconds) }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / RATE));
function noise(seed) { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 1073741823.5 - 1; }; }

/** A song whose every hit is known: kick, snare on 2 and 4, hats, a bass that changes with the bar. */
export function song({ bpm, start = 0, bars = 8, snare = {}, hat = 0.12, bass = [33, 36, 31, 29], skip = null }) {
  const grid = { bpm, start }, seconds = secondOf(grid, bars + 1) + 0.5, x = new Float32Array(Math.round(seconds * RATE)), random = noise(7);
  const { level = 0.5, late = 0, step: on = [4, 12] } = snare;
  const put = (time, long, of) => { const a = Math.round(time * RATE); for (let i = Math.max(0, -a); i < long * RATE && a + i < x.length; i++) x[a + i] += of(i / RATE); };
  for (let bar = 1; bar <= bars; bar++) {
    for (const s of [0, 7, 10]) put(secondOf(grid, bar, s), 0.15, (t) => 0.7 * Math.sin(2 * Math.PI * (50 * t + 4 * (1 - Math.exp(-t * 40)))) * Math.exp(-t * 22));
    for (const s of on) put(secondOf(grid, bar, s) + late, 0.2, (t) => level * (random() * Math.exp(-t * 25) + 0.5 * Math.sin(2 * Math.PI * 200 * t) * Math.exp(-t * 20)));
    for (let s = 0; s < 16; s += 2) { let before = 0; put(secondOf(grid, bar, s), 0.04, (t) => { const v = random(), y = v - before; before = v; return hat * y * Math.exp(-t * 90); }); }
    if (skip !== bar) put(secondOf(grid, bar, 0), (15 / bpm) * 15, (t) => 0.2 * Math.min(1, t * 60) * Math.sin(2 * Math.PI * hzOf(bass[(bar - 1) % bass.length]) * t));
  }
  return { channels: [x], rate: RATE, grid, bar: 1, bars };
}
