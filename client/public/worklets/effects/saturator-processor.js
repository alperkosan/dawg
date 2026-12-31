import { gated } from '../idle-gate.js';
import { secondsBefore } from '../motion.js';
import { LevelMatch } from '../level-match.js';
import { BlockDelay, Oversampler, oversamplingFactor } from '../oversampler.js';

const DRIVE_DB = [0, 5.6, 10.2, 14.8, 18.3, 20.7, 23.2];
const MAKEUP_DB = [
  [7.8, 2.3, -1.5, -4.4, -6.3, -7.6, -8.9],
  [7.9, 2.9, -0.2, -2.7, -4.7, -6.2, -8.1],
  [11.7, 6, 1.2, -2.8, -5.3, -7, -8.6],
  [7.8, 2.4, -1.5, -4.7, -6.9, -8.4, -9.9],
  [7.9, 3, -0.4, -3.2, -5.2, -6.6, -8],
];

function fixedGain(type, drive) {
  const row = MAKEUP_DB[type];
  const db = 20 * Math.log10(Math.max(0.001, drive));
  let gain = row[0] - db;
  if (db > 0) {
    let i = 1;
    while (i < row.length - 1 && db > DRIVE_DB[i]) i++;
    const t = Math.min(1, (db - DRIVE_DB[i - 1]) / (DRIVE_DB[i] - DRIVE_DB[i - 1]));
    gain = row[i - 1] + t * (row[i] - row[i - 1]);
  }
  return 0.7 * 10 ** (gain / 20);
}

function harmonics(y, drive, h2, h3, h4, h5) {
  const s = y * y;
  return Math.fround(y + drive * Math.abs(y) * (y * h2 + s * h3 + s * y * h4 + s * s * h5));
}

class Ramp {
  update(target, amount, frames) {
    this.start = this.end ?? target;
    const delta = target - this.start;
    this.end = Math.abs(delta) < 1e-7 ? target : this.start + amount * delta;
    this.step = (this.end - this.start) / frames;
  }
}

// Linear interpolation keeps Tape within 0.0000001 of its exponential bend.
const tapeTable = Float64Array.from({ length: 16386 }, (_, i) => 0.3 + 0.65 * (1 - Math.exp(-i / 1024)));

function tapeBend(a, legacy) {
  if (legacy) return 0.3 + 0.65 * (1 - Math.exp(-(a - 0.3) / 0.65));
  const pos = Math.min(16384, (a - 0.3) * (1024 / 0.65));
  const k = pos | 0;
  return tapeTable[k] + (tapeTable[k + 1] - tapeTable[k]) * (pos - k);
}

const bandNames = ['low', 'mid', 'high'];
const filter = () => ({ x1: 0, x2: 0 });
const TUBE_KNEE = { wide: 0.33, transformer: 0.28, tape: 0.38 };

class SaturatorProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'distortion', defaultValue: 0.25, minValue: 0, maxValue: 1.5 },
      { name: 'wet', defaultValue: 0.7, minValue: 0, maxValue: 1 },
      { name: 'makeup', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'autoGain', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'lowCutFreq', defaultValue: 20, minValue: 0, maxValue: 500 },
      { name: 'highCutFreq', defaultValue: 20000, minValue: 2000, maxValue: 20000 },
      { name: 'tone', defaultValue: 0, minValue: -12, maxValue: 12 },
      { name: 'headroom', defaultValue: 0, minValue: -12, maxValue: 12 },
      { name: 'multiband', defaultValue: 0, minValue: 0, maxValue: 1 }, // 0=off, 1=on
      { name: 'lowMidCrossover', defaultValue: 250, minValue: 50, maxValue: 500 },
      { name: 'midHighCrossover', defaultValue: 2500, minValue: 1000, maxValue: 8000 },
      { name: 'lowDrive', defaultValue: 1.0, minValue: 0, maxValue: 2.0 },
      { name: 'midDrive', defaultValue: 1.0, minValue: 0, maxValue: 2.0 },
      { name: 'highDrive', defaultValue: 1.0, minValue: 0, maxValue: 2.0 },
      { name: 'lowMix', defaultValue: 1.0, minValue: 0, maxValue: 1 },
      { name: 'midMix', defaultValue: 1.0, minValue: 0, maxValue: 1 },
      { name: 'highMix', defaultValue: 1.0, minValue: 0, maxValue: 1 },
      { name: 'oversampling', defaultValue: 2, minValue: 1, maxValue: 8 },
      { name: 'driveCurve', defaultValue: 3, minValue: 0, maxValue: 4 },
      { name: 'tapeBias', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      // 1 the tape goes on while the channel is silent. 0: as before 31.12.2026
      { name: 'steady', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'tapeWow', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'tapeFlutter', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'tapeSpeed', defaultValue: 1.0, minValue: 0.5, maxValue: 2.0 }
    ];
  }

  constructor(options) {
    super();
    this.before = secondsBefore(options);
    this.rate = globalThis.sampleRate || 48000;
    this.saturationMode = 'toasty';
    this.frequencyMode = 'wide';
    this.port.onmessage = ({ data: message }) => {
      const { type, data } = message;
      if (type === 'bypass') this.bypassed = Boolean(data?.bypassed ?? message.value);
      if (type === 'setSaturationMode') this.saturationMode = data.mode;
      if (type === 'setFrequencyMode') this.frequencyMode = data.mode;
      if (type === 'reset') this.path = this.previous = null;
    };
  }

  slept(seconds) {
    if (!this.steady) return;
    for (const { tape } of this.path.channels) {
      tape.wowPhase = (tape.wowPhase + 2 * Math.PI * 0.8 * seconds) % (2 * Math.PI);
      tape.flutterPhase = (tape.flutterPhase + 2 * Math.PI * 9 * seconds) % (2 * Math.PI);
    }
  }

  process(inputs, outputs, p) {
    this.steady = (p.steady?.[0] ?? 1) >= 0.5;
    const input = inputs[0], output = outputs[0];
    if (!input?.[0] || !output?.[0]) return true;
    const frames = input[0].length;
    const channels = Math.min(input.length, output.length, 2);
    if (!this.path || frames !== this.path.frames) {
      this.path = new SignalPath(p, this.rate, frames);
      this.slept(this.before);
      this.previous = null;
      this.safe = [new Float32Array(frames), new Float32Array(frames)];
      this.tail = [new Float32Array(frames), new Float32Array(frames)];
    }
    for (let ch = 0; ch < channels; ch++) {
      const src = input[ch], dst = this.safe[ch];
      for (let i = 0; i < frames; i++) dst[i] = Number.isFinite(src[i]) ? src[i] : 0;
      if (this.bypassed) output[ch].set(dst);
    }
    if (this.bypassed) return true;

    // Give new filters and delay lines a block to fill before bringing them in.
    if (!this.previous && !this.path.matches(p)) {
      this.previous = this.path;
      this.path = new SignalPath(p, this.rate, frames);
      if (this.path.legacy && this.previous.legacy) Object.assign(this.path.match, this.previous.match);
      this.fade = -frames;
    }
    this.path.render(this.safe, output, channels, p, this);
    if (this.previous) {
      this.previous.render(this.safe, this.tail, channels, p, this);
      const length = this.rate * 0.01;
      for (let i = 0; i < frames; i++) {
        const t = Math.max(0, Math.min(1, this.fade++ / length));
        const mix = t * t * (3 - 2 * t);
        for (let ch = 0; ch < channels; ch++) output[ch][i] = this.tail[ch][i] * (1 - mix) + output[ch][i] * mix;
      }
      if (this.fade >= length) this.previous = null;
    }
    return true;
  }
}

class SignalPath {
  constructor(p, rate, frames) {
    this.sampleRate = rate;
    this.frames = frames;
    this.amount = 1 - Math.exp(-frames / (0.01 * rate));
    this.dc = Math.exp(-2 * Math.PI * 5 / rate);
    this.factor = oversamplingFactor(p.oversampling[0]);
    this.multiband = p.multiband[0] >= 0.5;
    this.type = Math.floor(p.driveCurve[0]);
    this.legacy = p.makeup?.[0] < 0.5;
    this.match = this.legacy ? new LevelMatch(rate) : null;
    this.matchAmount = new Ramp();
    this.wet = new Ramp();
    this.tone = new Ramp();
    this.controls = Array.from({ length: this.multiband ? 3 : 1 }, () => ({
      drive: new Ramp(), input: new Ramp(), level: new Ramp(), mix: new Ramp()
    }));
    this.shaped = new Float32Array(frames);
    this.linear = new Float32Array(frames);
    this.whole = new Float32Array(frames);
    this.bands = this.controls.map(() => new Float32Array(frames));
    this.channels = [0, 1].map(() => {
      const os = this.controls.map(() => new Oversampler(this.factor, frames));
      return {
        os, dry: new BlockDelay(os[0].latency, frames), clean: new BlockDelay(os[0].latency, frames),
        previous: 0, flat: 0, dcX: 0, dcY: 0,
        lowCut: filter(), highCut: filter(), tilt: filter(),
        split: Array.from({ length: 9 }, filter),
        tape: { buffer: new Float32Array(Math.ceil(rate * 0.008)), pos: 0, wow: 0, flutter: 0, wowPhase: 0, flutterPhase: 0 }
      };
    });
  }

  matches(p) {
    return this.factor === oversamplingFactor(p.oversampling[0]) && this.type === Math.floor(p.driveCurve[0])
      && this.multiband === (p.multiband[0] >= 0.5) && this.legacy === (p.makeup?.[0] < 0.5);
  }

  update(p, modes) {
    const { amount, frames } = this;
    this.wet.update(p.wet[0], amount, frames);
    this.tone.update(p.tone[0], amount, frames);
    this.tiltStart = this.tone.step ? this.tilt : null;
    this.tapeBias = p.tapeBias[0];
    this.tapeWow = p.tapeWow[0];
    this.tapeFlutter = p.tapeFlutter[0];
    this.tapeSpeed = p.tapeSpeed[0];
    this.harmonicMode = modes.saturationMode === 'crunchy' ? 1 : modes.saturationMode === 'distress' ? 2 : 0;
    this.knee = TUBE_KNEE[modes.frequencyMode] ?? TUBE_KNEE.wide;
    const auto = p.autoGain[0] > 0.5;
    if (this.legacy) this.matchAmount.update(auto ? 1 : 0, amount, frames);
    const drive = 1 + p.distortion[0] * 9;
    const head = drive * (1 + p.headroom[0] / 12);
    for (let b = 0; b < this.controls.length; b++) {
      const control = this.controls[b];
      const d = this.multiband ? Math.max(0.001, drive * p[bandNames[b] + 'Drive'][0]) : drive;
      const into = this.multiband ? d * (head / drive) : head;
      let level = 0.7;
      if (auto) {
        if (!this.legacy) level = fixedGain(this.type, into) * (this.multiband ? 1.15 : 1);
        else level = (this.multiband ? Math.pow(d, -0.4) : Math.pow(10, (-20 * Math.log10(d) * 0.4) / 20)) * 0.85;
      }
      control.drive.update(d, amount, frames);
      control.input.update(into, amount, frames);
      // Glide the combined gain. Ramping a near-zero band drive and its reciprocal separately would spike.
      control.level.update(this.legacy ? level : level * Math.max(into, 0.001), amount, frames);
      control.mix.update(this.multiband ? p[bandNames[b] + 'Mix'][0] : 1, amount, frames);
    }
    if (this.lowFreq !== p.lowCutFreq[0]) {
      this.lowFreq = p.lowCutFreq[0];
      this.lowCut = this.lowFreq > 20 ? this.calculateHighpass(this.lowFreq) : null;
    }
    if (this.highFreq !== p.highCutFreq[0]) {
      this.highFreq = p.highCutFreq[0];
      this.highCut = this.highFreq < 19000 ? this.calculateLowpass(this.highFreq) : null;
    }
    if (this.tone.end !== this.lastTone) {
      this.lastTone = this.tone.end;
      this.tilt = this.calculateTilt(this.lastTone);
    }
    if (this.multiband) {
      if (this.low?.freq !== p.lowMidCrossover[0]) this.low = this.crossover(p.lowMidCrossover[0]);
      if (this.high?.freq !== p.midHighCrossover[0]) this.high = this.crossover(p.midHighCrossover[0]);
    }
  }

  render(input, output, channels, p, modes) {
    const { frames, match, wet, linear, shaped } = this;
    this.update(p, modes);
    const from = match ? match.gain : 1;
    const step = match ? match.next(this.matchAmount.end) / frames : 0;
    const { input: driveIn, level } = this.controls[0];
    let powerIn = 0, powerOut = 0;
    for (let ch = 0; ch < channels; ch++) {
      const state = this.channels[ch];
      linear.set(input[ch]);
      if (this.lowCut) this.filterBlock(linear, state.lowCut, this.lowCut);
      if (this.highCut) this.filterBlock(linear, state.highCut, this.highCut);
      if (this.lastTone || this.tone.step) this.filterBlock(linear, state.tilt, this.tilt, this.tiltStart);
      if (match) for (let i = 0; i < frames; i++) powerIn += linear[i] * linear[i];

      if (!this.multiband) {
        let prev = state.previous;
        for (let i = 0; i < frames; i++) {
          const x = linear[i];
          const coloured = x + 0.15 * prev;
          // Preserve the original rounding into the legacy oversampler.
          linear[i] = this.legacy && this.type !== 4 ? coloured * (driveIn.start + i * driveIn.step) : coloured;
          prev = x;
        }
        state.previous = prev;
      }
      if (this.type === 4 && (this.tapeWow || this.tapeFlutter || state.tape.wow || state.tape.flutter)) {
        for (let i = 0; i < frames; i++) linear[i] = this.tapeTransport(linear[i], state.tape);
      }
      if (this.multiband) this.splitBands(state);
      this.shape(state);
      const delayed = state.dry.push(this.multiband ? this.whole : input[ch]);
      const clean = this.multiband ? state.clean.push(linear) : null;
      const dst = output[ch];
      let { dcX, dcY, flat } = state;
      for (let i = 0; i < frames; i++) {
        dcY = shaped[i] - dcX + this.dc * dcY;
        dcX = shaped[i];
        let driven;
        if (clean) driven = dcY + clean[i];
        else {
          // Invert the input colour after saturation, keeping the low-frequency gain.
          flat = 1.15 * dcY - 0.15 * flat;
          driven = flat * (level.start + i * level.step);
        }
        if (match) powerOut += driven * driven;
        const mix = wet.start + i * wet.step;
        dst[i] = delayed[i] * (1 - mix) + driven * (from + step * i) * mix;
      }
      state.dcX = dcX;
      state.dcY = Math.abs(dcY) < 1e-20 ? 0 : dcY;
      state.flat = Math.abs(flat) < 1e-20 ? 0 : flat;
    }
    if (match) match.add(powerIn, powerOut, frames);
  }

  crossover(freq) {
    const lp = this.calculateLowpass(freq, Math.SQRT1_2);
    const hp = this.calculateHighpass(freq, Math.SQRT1_2);
    // The sum of an LR4 pair is a second-order all-pass.
    const ap = { ...lp, b0: lp.a2, b1: lp.a1, b2: 1 };
    return { freq, lp, hp, ap };
  }

  splitBands({ split }) {
    const { linear, low, high, whole } = this;
    const [lo, mid, hi] = this.bands;
    lo.set(linear);
    this.filterBlock(lo, split[0], low.lp);
    this.filterBlock(lo, split[1], low.lp);
    this.filterBlock(lo, split[2], high.ap);
    mid.set(linear);
    this.filterBlock(mid, split[3], low.hp);
    this.filterBlock(mid, split[4], low.hp);
    hi.set(mid);
    this.filterBlock(mid, split[5], high.lp);
    this.filterBlock(mid, split[6], high.lp);
    this.filterBlock(hi, split[7], high.hp);
    this.filterBlock(hi, split[8], high.hp);
    for (let i = 0; i < linear.length; i++) whole[i] = lo[i] + mid[i] + hi[i];
    linear.fill(0);
  }

  shape(state) {
    const { frames, factor, linear, multiband } = this;
    const n = frames * factor;
    const tape = this.type === 4;
    const mode = this.harmonicMode;
    const h2 = 0.08 * (mode === 0 ? 1.3 : mode === 1 ? 0.2 : 0.9);
    const h3 = 0.05 * (mode === 0 ? 0.1 : mode === 1 ? 1.4 : 0.9);
    const h4 = 0.02 * (mode === 0 ? 0.15 : mode === 2 ? 0.1 : 0);
    const h5 = 0.01 * (mode === 1 ? 0.2 : mode === 2 ? 0.05 : 0);
    const speed = tape ? this.tapeSpeed : 1;
    const bias = tape ? (this.tapeBias - 0.5) * 0.1 : 0;
    let sum;
    for (let b = 0; b < this.controls.length; b++) {
      const { input, drive, mix, level } = this.controls[b];
      const band = multiband ? this.bands[b] : linear;
      if (multiband && (mix.start !== 1 || mix.step)) {
        for (let i = 0; i < frames; i++) linear[i] += band[i] * (1 - mix.start - mix.step * i);
      }
      if (this.legacy && (multiband || tape)) {
        for (let i = 0; i < frames; i++) band[i] *= speed * (input.start + input.step * i);
      } else if (speed !== 1) {
        for (let i = 0; i < frames; i++) band[i] *= speed;
      }
      const x = state.os[b].up(band);
      if (!b) sum = x;
      const scale = this.legacy ? 1 : input.start;
      const gain = (multiband ? mix.start * level.start : 1) / (this.legacy ? 1 : Math.max(0.001, scale));
      if (this.type === 3 && !multiband && !input.step && !drive.step && !level.step) {
        this.tube(x, n, scale, gain, drive.start, h2, h3, h4, h5);
        continue;
      }
      if (!input.step && !drive.step && !mix.step && !level.step) {
        const offset = bias * input.start;
        const zero = bias ? harmonics(this.bend(offset), drive.start, h2, h3, h4, h5) : 0;
        for (let i = 0; i < n; i++) {
          const y = this.bend(x[i] * scale + offset);
          const v = (harmonics(y, drive.start, h2, h3, h4, h5) - zero) * gain;
          sum[i] = b ? sum[i] + v : v;
        }
        continue;
      }
      for (let i = 0; i < n; i++) {
        const t = i / factor;
        const d = drive.start + drive.step * t;
        const into = input.start + input.step * t;
        const offset = bias * into;
        let v = harmonics(this.bend((this.legacy ? x[i] : x[i] * into) + offset), d, h2, h3, h4, h5);
        // Remove the response to silence before any bias can reach the down-filter.
        if (bias) v -= harmonics(this.bend(offset), d, h2, h3, h4, h5);
        if (!this.legacy) v /= Math.max(0.001, into);
        if (multiband) v = Math.fround(v) * ((mix.start + mix.step * t) * (level.start + level.step * t));
        sum[i] = b ? sum[i] + v : v;
      }
    }
    state.os[0].down(this.shaped);
  }

  /** The usual curve with settings at rest: bend(), twice through its knee, and harmonics() in one piece. */
  tube(x, n, scale, gain, drive, h2, h3, h4, h5) {
    const { knee } = this, room = 0.95 - knee;
    for (let i = 0; i < n; i++) {
      const v = x[i] * scale;
      let a = Math.abs(v);
      if (a > knee) {
        const z = (a - knee) / room;
        a = knee + room * (z >= 3 ? 1 : z * (27 + z * z) / (27 + 9 * z * z));
        if (a > knee) {
          const w = (a - knee) / room;
          a = knee + room * (w >= 3 ? 1 : w * (27 + w * w) / (27 + 9 * w * w));
        }
      }
      const y = Math.fround((v < 0 ? -a : a) * 0.5), s = y * y;
      x[i] = Math.fround(y + drive * Math.abs(y) * (y * h2 + s * h3 + s * y * h4 + s * s * h5)) * gain;
    }
  }

  bend(x) {
    const sign = x < 0 ? -1 : 1;
    let a = Math.abs(x);
    const passes = this.multiband ? 1 : 2;
    for (let i = 0; i < passes; i++) {
      switch (this.type) {
        case 0: if (a > 0.7) a = 0.7 + (a - 0.7) * 0.1; break;
        case 1: if (a > 0.5) a = 0.5 + (a - 0.5) * 0.3; break;
        case 2: a = Math.min(0.95, a * 0.8); break;
        case 4: {
          if (a <= 0.3) return Math.fround(sign * a * 0.5);
          a = tapeBend(a, this.legacy);
          break;
        }
        default: {
          const room = 0.95 - this.knee;
          if (a <= this.knee) return Math.fround(sign * a * 0.5);
          const z = (a - this.knee) / room;
          a = this.knee + room * (z >= 3 ? 1 : z * (27 + z * z) / (27 + 9 * z * z));
        }
      }
    }
    return Math.fround(sign * a * 0.5);
  }

  filterBlock(x, state, coeffs, start = null) {
    let { x1, x2 } = state;
    let { b0, b1, b2, a1, a2 } = coeffs;
    for (let i = 0; i < x.length; i++) {
      if (start) {
        const t = i / x.length;
        b0 = start.b0 + t * (coeffs.b0 - start.b0);
        b1 = start.b1 + t * (coeffs.b1 - start.b1);
        b2 = start.b2 + t * (coeffs.b2 - start.b2);
        a1 = start.a1 + t * (coeffs.a1 - start.a1);
        a2 = start.a2 + t * (coeffs.a2 - start.a2);
      }
      const input = x[i];
      const y = b0 * input + x1;
      x1 = b1 * input - a1 * y + x2;
      x2 = b2 * input - a2 * y;
      x[i] = y;
    }
    state.x1 = Number.isFinite(x1) && Math.abs(x1) > 1e-20 ? x1 : 0;
    state.x2 = Number.isFinite(x2) && Math.abs(x2) > 1e-20 ? x2 : 0;
  }

  // Wow (slow) and flutter (fast) pitch drift. Exact pass-through when both are 0.
  tapeTransport(sample, tape) {
    const { buffer } = tape;
    const size = buffer.length;
    const inc = 2 * Math.PI / this.sampleRate;
    tape.wow += (this.tapeWow - tape.wow) * 0.0005;
    tape.flutter += (this.tapeFlutter - tape.flutter) * 0.0005;
    if (tape.wow < 1e-5) tape.wow = 0;
    if (tape.flutter < 1e-5) tape.flutter = 0;
    tape.wowPhase += 0.8 * inc;
    if (tape.wowPhase > 6.283185307179586) tape.wowPhase -= 6.283185307179586;
    tape.flutterPhase += 9 * inc;
    if (tape.flutterPhase > 6.283185307179586) tape.flutterPhase -= 6.283185307179586;

    buffer[tape.pos] = sample;
    // Swing in seconds: 2.4 ms at 0.8 Hz is 1.2% pitch drift, 0.1 ms at 9 Hz is 0.6%
    const delay = ((1 + Math.sin(tape.wowPhase)) * tape.wow * 0.0024
      + (1 + Math.sin(tape.flutterPhase)) * tape.flutter * 0.0001) * this.sampleRate;
    const whole = Math.floor(delay);
    const frac = delay - whole;
    const i0 = (tape.pos - whole + size) % size;
    const i1 = (i0 - 1 + size) % size;
    if (++tape.pos >= size) tape.pos = 0;
    return buffer[i0] + (buffer[i1] - buffer[i0]) * frac;
  }

  // Biquad filter calculations
  calculateHighpass(freq, Q = 0.707) {
    const omega = 2 * Math.PI * freq / this.sampleRate;
    const sn = Math.sin(omega);
    const cs = Math.cos(omega);
    const alpha = sn / (2 * Q);

    const b0 = (1 + cs) / 2;
    const b1 = -(1 + cs);
    const b2 = (1 + cs) / 2;
    const a0 = 1 + alpha;
    const a1 = -2 * cs;
    const a2 = 1 - alpha;

    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  }

  calculateLowpass(freq, Q = 0.707) {
    const omega = 2 * Math.PI * freq / this.sampleRate;
    const sn = Math.sin(omega);
    const cs = Math.cos(omega);
    const alpha = sn / (2 * Q);

    const b0 = (1 - cs) / 2;
    const b1 = 1 - cs;
    const b2 = (1 - cs) / 2;
    const a0 = 1 + alpha;
    const a1 = -2 * cs;
    const a2 = 1 - alpha;

    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  }

  calculateTilt(gain) {
    // Tilt EQ: Pivots around 1kHz
    // Positive gain: boost highs, cut lows (brighten)
    // Negative gain: cut highs, boost lows (darken)

    const pivotFreq = 1000; // Pivot point at 1kHz
    const omega = 2 * Math.PI * pivotFreq / this.sampleRate;
    const sn = Math.sin(omega);
    const cs = Math.cos(omega);

    // Use low-shelf formula but invert for tilt behavior
    const A = Math.pow(10, Math.abs(gain) / 40);
    const Q = 0.707; // Butterworth Q
    const alpha = sn / (2 * Q);

    let b0, b1, b2, a0, a1, a2;

    if (gain >= 0) {
      // Positive: High-shelf boost (brighten)
      b0 = A * ((A + 1) + (A - 1) * cs + 2 * Math.sqrt(A) * alpha);
      b1 = -2 * A * ((A - 1) + (A + 1) * cs);
      b2 = A * ((A + 1) + (A - 1) * cs - 2 * Math.sqrt(A) * alpha);
      a0 = (A + 1) - (A - 1) * cs + 2 * Math.sqrt(A) * alpha;
      a1 = 2 * ((A - 1) - (A + 1) * cs);
      a2 = (A + 1) - (A - 1) * cs - 2 * Math.sqrt(A) * alpha;
    } else {
      // Negative: Low-shelf boost (darken)
      b0 = A * ((A + 1) - (A - 1) * cs + 2 * Math.sqrt(A) * alpha);
      b1 = 2 * A * ((A - 1) - (A + 1) * cs);
      b2 = A * ((A + 1) - (A - 1) * cs - 2 * Math.sqrt(A) * alpha);
      a0 = (A + 1) + (A - 1) * cs + 2 * Math.sqrt(A) * alpha;
      a1 = -2 * ((A - 1) + (A + 1) * cs);
      a2 = (A + 1) + (A - 1) * cs - 2 * Math.sqrt(A) * alpha;
    }

    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  }
}

registerProcessor('saturator-processor', gated(SaturatorProcessor));
