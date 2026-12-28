/** Sixteen fixed read heads. Crossfade between rooms without sliding the pitch. */
import { Cut, NoteMix } from '../note-mix.js';
import { networkOf, targetsOf } from './rules.js';

const LEFT = [-1, 1, 1, -1, 1, -1, 1, -1, 1, 1, 1, -1, 1, 1, 1, 1];
const RIGHT = [-1, -1, 1, 1, 1, 1, -1, 1, -1, 1, 1, -1, 1, 1, -1, -1];
const INPUT = [1, -1, -1, 1, 1, 1, -1, -1, 1, -1, 1, 1, -1, -1, -1, 1];
const WEIGHT = [[0.52, -0.47, 0.47, 0.32, -0.29, 0.24, -0.18, 0.13], [0.53, 0.44, -0.45, 0.37, 0.3, -0.24, 0.17, -0.13]];
const KEYS = ['size', 'decay', 'distance', 'wet', 'direct', 'width', 'duck', 'lowCut', 'reverbAlgorithm'];
const block = () => new Float64Array(128);
const room = [block(), block()], entry = [block(), block()], gate = block();
const smooth = (x) => x * x * (3 - 2 * x);
const finite = (x) => Number.isFinite(x) ? x : 0;

class Scatter {
  constructor(rate, right) {
    this.cut = new Cut();
    this.stages = (right ? [0.31, 0.53, 0.83, 1.31, 1.93, 2.53, 3.73] : [0.23, 0.43, 0.71, 1.13, 1.73, 2.77, 3.41])
      .map((ms) => new Float32Array(Math.round(ms * rate / 1000)));
    this.at = new Int32Array(this.stages.length);
    this.coil = new Float64Array(32 * 5);
    this.sheet = new Float64Array(24);
    this.reset();
  }

  reset() {
    this.cut.a = this.cut.b = this.cursor = 0;
    for (const line of this.stages) line.fill(0);
    this.at.fill(0);
    this.coil.fill(0);
    this.sheet.fill(0);
  }

  run(x, frames, p, v) {
    this.cut.run(x, p.low, v.low, Math.SQRT2, true, frames);
    const { coil, sheet, stages, at } = this;
    // Flexural waves arrive high end first. A coil stretches the upper part of the passband instead.
    if (p.plate || v.plate) for (let i = 0; i < frames; i++) {
      let y = x[i];
      for (let j = 0; j < sheet.length; j++) {
        const z = sheet[j] - 0.78 * y;
        sheet[j] = y + 0.78 * z;
        y = z;
      }
      x[i] += (y - x[i]) * (p.plate + (v.plate - p.plate) * (i + 1) / frames);
    }
    if (p.spring || v.spring) for (let i = 0; i < frames; i++) {
      let y = x[i];
      for (let j = this.cursor; j < coil.length; j += 5) {
        const z = coil[j] + 0.65 * y;
        coil[j] = y - 0.65 * z;
        y = z;
      }
      this.cursor = (this.cursor + 1) % 5;
      x[i] += (y - x[i]) * (p.spring + (v.spring - p.spring) * (i + 1) / frames);
    }
    if (p.plate && !v.plate) sheet.fill(0);
    if (p.spring && !v.spring) coil.fill(0);
    for (let k = 0; k < stages.length; k++) {
      const line = stages[k];
      let j = at[k];
      for (let i = 0; i < frames; i++) {
        const y = line[j] - 0.61 * x[i];
        line[j] = x[i] + 0.61 * y;
        if (++j === line.length) j = 0;
        x[i] = y;
      }
      at[k] = j;
    }
  }
}

export class Room extends NoteMix {
  constructor(rate, butterfly) {
    super(rate);
    this.butterfly = butterfly;
    const length = 2 ** Math.ceil(Math.log2(0.16 * rate));
    this.mask = length - 1;
    this.memory = Array.from({ length: 18 }, () => new Float32Array(length));
    this.filters = [new Scatter(rate, false), new Scatter(rate, true)];
    this.damped = new Float64Array(16);
    this.feed = new Float64Array(16);
    this.top = [0, 0];
    this.reset();
  }

  reset() {
    if (this.used) {
      for (const line of this.memory) line.fill(0);
      for (const filter of this.filters) filter.reset();
      this.damped.fill(0);
      this.top.fill(0);
    }
    this.resetMix();
    this.used = this.at = 0;
    this.settings = this.layout = this.current = this.network = null;
    this.fade = 1;
  }

  aim(parameters) {
    const { settings, layout, rate } = this;
    let changed = !settings;
    if (settings) for (const key of KEYS) if (parameters[key][0] !== settings[key]) { changed = true; break; }
    if (!changed && (this.fade < 1 || layout === settings)) return;
    const s = { engine: 1 };
    for (const key of KEYS) s[key] = parameters[key][0];
    // A new read position waits for the previous fade. Level changes never wait.
    if (this.fade === 1) {
      if (!layout || layout.size !== s.size || layout.decay !== s.decay || layout.distance !== s.distance || layout.reverbAlgorithm !== s.reverbAlgorithm) {
        const net = networkOf(s, rate);
        if (layout && (layout.size !== s.size || layout.decay !== s.decay || layout.reverbAlgorithm !== s.reverbAlgorithm || this.network.pre !== net.pre)) {
          this.old = this.network;
          this.oldLate = this.current.late;
          this.fade = 0;
        }
        this.network = net;
      }
      this.layout = s;
    }
    this.goal = targetsOf(s, rate, this.network);
    this.settings = s;
  }

  process(input, output, parameters) {
    const [l, r = l] = input, frames = l.length, { rate, mask, memory, damped, feed, butterfly } = this;
    this.aim(parameters);
    const { network, old, goal: v } = this, p = this.current || v;
    this.current = v;
    // Anchor the first detector window to sound, independently of silent pre-roll or block boundaries.
    if (!this.aligned) for (let i = 0; i < frames; i++) {
      if (l[i] || r[i]) { this.place(-i / rate); break; }
    }
    const gated = this.open(frames, gate);
    for (let i = 0; i < frames; i++) {
      this.lead = Math.min(1, this.lead + 1 / (0.01 * rate));
      const g = this.lead * (gated ? gate[i] : 1);
      entry[0][i] = finite(l[i]) * g;
      entry[1][i] = finite(r[i]) * g;
    }
    for (let c = 0; c < 2; c++) this.filters[c].run(entry[c], frames, p, v);
    let { at, fade } = this;
    for (let n = 0; n < frames; n++, at++) {
      const f = smooth(fade), k = (n + 1) / frames;
      const early = p.early + (v.early - p.early) * k;
      const level = p.late + (v.late - p.late) * k;
      const late = fade < 1 ? this.oldLate + (level - this.oldLate) * f : level;
      const top = p.top + (v.top - p.top) * k;
      let left = 0, right = 0;
      for (let i = 0; i < 16; i++) {
        const line = memory[i], next = network.lines[i];
        let x = line[(at - next.frames) & mask], { pole, gain } = next;
        if (fade < 1) {
          const last = old.lines[i];
          x += (line[(at - last.frames) & mask] - x) * (1 - f);
          gain += (last.gain - gain) * (1 - f);
          pole += (last.pole - pole) * (1 - f);
        }
        left += x * LEFT[i];
        right += x * RIGHT[i];
        damped[i] = x + pole * (damped[i] - x);
        feed[i] = gain * damped[i];
      }
      for (let i = 0; i < 16; i += 4) butterfly(feed, i, 1);
      for (let i = 0; i < 4; i++) butterfly(feed, i, 4);
      for (let c = 0; c < 2; c++) {
        const line = memory[16 + c], wall = network.walls[c];
        line[at & mask] = entry[c][n];
        let x = line[(at - network.pre) & mask], near = 0;
        if (fade < 1) x += (line[(at - old.pre) & mask] - x) * (1 - f);
        for (let j = 0; j < 8; j++) {
          // A wall across the room answers a hard-panned hit too.
          const side = memory[16 + (c ^ (j & 1))];
          let tap = side[(at - wall[j]) & mask];
          if (fade < 1) tap += (side[(at - old.walls[c][j]) & mask] - tap) * (1 - f);
          near += tap * WEIGHT[c][j];
          const i = 2 * j + c;
          memory[i][at & mask] = INPUT[i] * x + feed[i] * 0.25;
        }
        this.top[c] += top * (early * near + late * (c ? right : left) - this.top[c]);
        room[c][n] = this.top[c];
      }
      fade = Math.min(1, fade + 1 / (0.035 * rate));
    }
    this.used = 1;
    this.at = at & mask;
    this.fade = fade;
    this.mix(l, r, output[0], output[1], v, p, frames, room, gated ? gate : null);
    if (!Number.isFinite(this.top[0] + this.top[1])) this.reset();
  }
}
