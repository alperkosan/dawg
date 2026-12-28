/**
 * MODERN DELAY PROCESSOR
 *
 * Multi-tap stereo delay with:
 * - Independent L/R delay lines
 * - Ping-pong cross-feedback
 * - Multi-mode filtering
 * - Tape-style saturation
 * - Diffusion (allpass)
 *
 * All that is `engine` 0, the sound of projects from before 2027. `engine` 1 is another Delay behind the same settings: see
 * ../delay/echo.js for what it does and ../delay/rules.js for what its numbers mean. It alone knows `lowCut`, `duck` and chosen notes.
 */
import { Echo } from '../delay/echo.js';
import { NoteGate } from '../delay/gate.js';
import { mixOf, stepOf } from '../delay/rules.js';
import { fastTanh } from '../fast-tanh.js';
import { gated } from '../idle-gate.js';
import { BlockDelay, Oversampler } from '../oversampler.js';

const TAU = 2 * Math.PI;
const BEATS = [0.125, 0.25, 0.5, 1, 2, 4, 0.75, 1.5, 1 / 3, 2 / 3];
const finite = x => Number.isFinite(x) ? x : 0;
const clamp = x => Math.max(-0.95, Math.min(0.95, x));
const whole = (value, previous) => Number.isInteger(value) ? value : previous;
const smooth = x => x * x * (3 - 2 * x);

function read(line, at, delay) {
  const n = line.length;
  const d = Math.max(2, delay);
  const integer = d | 0;
  let index = at - integer;
  if (index < 0) index += n;
  const b = line[index];
  const f = d - integer;
  if (!f) return b;
  // Increasing delay points backwards in the ring.
  const a = line[index + 1 === n ? 0 : index + 1];
  const c = line[index ? index - 1 : n - 1];
  const e = line[index < 2 ? index + n - 2 : index - 2];
  return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - e + f * (e - a + 3 * (b - c))));
}

// Echoes that stand still are worked out one part at a time for the whole block, see steady(). Shared by all delays.
const BLOCK = 128;
const block = () => new Float64Array(BLOCK);
const WAY_L = block(), WAY_R = block(), X = block(), Y = block();

class Diffuser {
  constructor(length) {
    this.buffer = new Float32Array(length);
    this.at = 0;
  }

  reset(scale) {
    this.length = Math.max(1, Math.floor(this.buffer.length * scale));
    this.at = 0;
    this.buffer.fill(0);
  }

  run(x, g) {
    const delayed = this.buffer[this.at];
    const w = x + delayed * g;
    this.buffer[this.at] = w;
    if (++this.at === this.length) this.at = 0;
    return delayed - w * g;
  }

  block(x, g) {
    const { buffer, length } = this;
    let { at } = this;
    for (let i = 0; i < BLOCK; i++) {
      const delayed = buffer[at];
      const w = x[i] + delayed * g;
      buffer[at] = w;
      if (++at === length) at = 0;
      x[i] = delayed - w * g;
    }
    this.at = at;
  }
}

class EchoLine {
  constructor(sr, first, second) {
    this.buffer = new Float32Array(Math.ceil(6.01 * sr));
    this.a = new Diffuser(Math.floor(first * sr));
    this.b = new Diffuser(Math.floor(second * sr));
    this.acceleration = 1 - Math.exp(-1 / (0.005 * sr));
    this.glide = 1 - Math.exp(-1 / (0.12 * sr));
    this.step = 1 / (0.03 * sr);
    this.reset();
  }

  /** `used`: how much has been written since the last time. Six seconds of memory take too long to empty for nothing. */
  reset(used = 0) {
    this.buffer.fill(0, 0, used);
    this.time = this.speed = 0;
    this.fade = 1;
    this.filter = 0;
    this.blend = 0;
    this.warm = 0;
  }

  setTime(time, glide, diffuse, legacy) {
    const first = !this.time;
    if (first) this.time = time;
    this.target = time;
    if (!glide) this.speed = 0;
    if (!glide && this.fade === 1 && this.time !== time) {
      this.previous = this.time;
      this.time = time;
      this.fade = 0;
    }
    // For short slapbacks the two diffusers must fit inside the repeat.
    if (first || (!this.blend && !this.warm && diffuse)) {
      this.legacy = legacy;
      const scale = legacy ? 1 : Math.min(0.5, time * 0.03 / (this.a.buffer.length + this.b.buffer.length));
      this.a.reset(scale);
      this.b.reset(scale);
      this.advance = legacy ? 0 : this.a.length + this.b.length;
      this.blend = first && diffuse ? 1 : 0;
      this.ramp = this.blend ? 1 : 0;
      this.warm = this.blend ? 0 : this.a.length + this.b.length + Math.ceil(0.5 / this.step);
    }
    this.diffuse = diffuse && this.legacy === legacy && this.advance <= time - 2;
    if (!this.diffuse && !this.blend) this.warm = 0;
  }

  tap(at, shift) {
    const x = read(this.buffer, at, this.time + shift);
    if (this.fade === 1) return x;
    const old = read(this.buffer, at, this.previous + shift);
    return old + (x - old) * smooth(this.fade);
  }

  sample(at, shift, glide, g) {
    if (this.fade < 1) this.fade = Math.min(1, this.fade + this.step);
    if (glide) {
      const speed = Math.max(-0.5, Math.min(0.5, (this.target - this.time) * this.glide));
      this.speed += (speed - this.speed) * this.acceleration;
      this.time += this.speed;
    }
    if (!this.diffuse && !this.blend) return this.tap(at, shift);
    this.ramp = Math.min(1, this.ramp + 2 * this.step);
    const diffused = this.b.run(this.a.run(this.tap(at, shift - this.advance) * smooth(this.ramp), g), g);
    if (this.warm) this.warm--;
    else this.blend = Math.max(0, Math.min(1, this.blend + (this.diffuse ? this.step : -this.step)));
    if (this.blend === 1) return diffused;
    const direct = this.tap(at, shift);
    return direct + (diffused - direct) * smooth(this.blend);
  }
}

/** Whether the line only has to be read, far enough back for a whole block at once. */
function settled(line, glide, reach) {
  const diffused = line.diffuse && line.blend === 1 && line.ramp === 1 && !line.warm, plain = !line.diffuse && !line.blend;
  return line.fade === 1 && (diffused || plain) && (glide || line.time === line.target)
    && Math.min(line.time, line.target) - (diffused ? line.advance : 0) - reach > 2 * BLOCK;
}

/** A block from a settled line. `way` holds the movement of the tap on entry. */
function follow(line, at, way, out, glide, g) {
  const { buffer } = line, n = buffer.length, advance = line.blend ? line.advance : 0;
  let { time } = line;
  if (glide && (line.speed || time !== line.target)) {
    let { speed } = line;
    for (let i = 0; i < BLOCK; i++) {
      const goal = Math.max(-0.5, Math.min(0.5, (line.target - time) * line.glide));
      speed += (goal - speed) * line.acceleration;
      time += speed;
      way[i] = time + (way[i] - advance);
    }
    line.speed = speed;
    line.time = time;
  } else for (let i = 0; i < BLOCK; i++) way[i] = time + (way[i] - advance);
  for (let i = 0; i < BLOCK; i++) {
    const d = way[i], integer = d | 0, f = d - integer;
    let index = at + i - integer;
    if (index < 0) index += n;
    else if (index >= n) index -= n;
    const b = buffer[index];
    const a = buffer[index + 1 === n ? 0 : index + 1];
    const c = buffer[index ? index - 1 : n - 1];
    const e = buffer[index < 2 ? index + n - 2 : index - 2];
    out[i] = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - e + f * (e - a + 3 * (b - c))));
  }
  if (line.blend) {
    line.a.block(out, g);
    line.b.block(out, g);
  }
}

class ModernDelayProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'timing', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'timeLeft', defaultValue: 0.375, minValue: 0.001, maxValue: 4 },
      { name: 'timeRight', defaultValue: 0.5, minValue: 0.001, maxValue: 4 },
      { name: 'feedbackLeft', defaultValue: 0.4, minValue: 0, maxValue: 1 },
      { name: 'feedbackRight', defaultValue: 0.4, minValue: 0, maxValue: 1 },
      { name: 'pingPong', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'wet', defaultValue: 0.35, minValue: 0, maxValue: 1 },
      { name: 'filterFreq', defaultValue: 8000, minValue: 100, maxValue: 20000 },
      { name: 'saturation', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'diffusion', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'wobble', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'flutter', defaultValue: 0, minValue: 0, maxValue: 1 },
      // Delay model (0=Digital, 1=Tape, 2=Analog, 3=BBD, with engine 1 also 4=Haze)
      { name: 'delayModel', defaultValue: 0, minValue: 0, maxValue: 4 },
      // Stereo width of the echoes: 0 = mono, 1 = as they are, 2 = twice the side signal
      { name: 'width', defaultValue: 1, minValue: 0, maxValue: 2 },
      // Tempo sync (0=off, 1=on)
      { name: 'tempoSync', defaultValue: 0, minValue: 0, maxValue: 1 },
      // Note division (0=1/32, 1=1/16, 2=1/8, 3=1/4, 4=1/2, 5=1/1, 6=1/8., 7=1/4., 8=1/8t, 9=1/4t)
      { name: 'noteDivision', defaultValue: 3, minValue: 0, maxValue: 9 },
      // BPM (for tempo sync calculation)
      { name: 'bpm', defaultValue: 120, minValue: 20, maxValue: 400 },
      { name: 'direct', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'engine', defaultValue: 0, minValue: 0, maxValue: 1 },
      // Engine 1: Hz below which nothing echoes (0: everything does), and how far an echo steps back while a note is struck
      { name: 'lowCut', defaultValue: 0, minValue: 0, maxValue: 1000 },
      { name: 'duck', defaultValue: 0, minValue: 0, maxValue: 1 }
    ];
  }

  constructor(options) {
    super();
    const sr = this.sr = globalThis.sampleRate || 48000;
    this.settings = options?.processorOptions?.settings || {};
    this.quick = Boolean(options?.processorOptions?.quick);
    this.left = new EchoLine(sr, 0.0073, 0.0113);
    this.right = new EchoLine(sr, 0.0079, 0.0119);
    this.echo = [new Float32Array(128), new Float32Array(128)];
    this.saturated = new Float32Array(128);
    this.over = [new Oversampler(2), new Oversampler(2)];
    this.late = [new BlockDelay(31), new BlockDelay(31)];
    this.flutterPeriod = Math.round(sr / 25);
    this.flutterPole = 1 - Math.exp(-TAU * 14 / sr);
    this.second = null; // engine 1
    this.gate = null; // chosen notes
    this.plain = this.listen = 0;
    this.match = this.goalGain = 1;
    this.share = -1; // of engine 1 in what is heard; -1 before the first block
    this.reset();
    this.place(options?.processorOptions?.sync);
    this.port.onmessage = ({ data: message }) => {
      this.receive(message);
      if (message.type === 'before') {
        this.listen = message.on ? 1 : 0;
        if (message.on) {
          this.goalGain = message.gain ?? 1;
          if (!this.plain) this.match = this.goalGain;
        }
      }
      if (message.type === 'updateSettings') { Object.assign(this.settings, message.data); this.calm = null; }
      if (message.type === 'bypass') this.bypassed = Boolean(message.data?.bypassed ?? message.value);
      if (message.type === 'reset' || message.type === 'flush') {
        if (!this.current || this.bypassed || this._quietFrames) this.reset();
        else this.stop = 1;
      }
    };
  }

  reset() {
    this.left.reset(this.used);
    this.right.reset(this.used);
    this.used = 0;
    this.over[0].reset();
    this.over[1].reset();
    this.late[0].reset();
    this.late[1].reset();
    this.seed = 0x12345678;
    this.at = this.phase = this.tick = this.goal = this.flutter1 = this.flutter2 = this.flutter3 = 0;
    this._meterBlocks = this._meterL = this._meterR = 0;
    this.model = this.sync = this.stop = 0;
    this.inputFade = 1;
    this.note = 3;
    this.timing = 1;
    this.current = null;
    this.satReady = false;
    this.calm = null; // what steady() needs, while nothing moves
  }

  /**
   * For engine 1, from DelayEffect.js and songTempo.js.
   *   notes  { turns: [{ beat, open }] | null }: only what plays while it is open echoes, see ../delay/gate.js
   *   clock  { clock } as followInsert gives it, `tempo`: the map of a song that moves its tempo, null: it keeps one
   *   sync   { beats, time }: where the song is
   */
  receive(message) {
    const { type } = message, now = globalThis.currentFrame || 0;
    if (type === 'notes') {
      (this.gate ||= new NoteGate(this.sr)).know(message.turns);
      this.port.postMessage({ type: 'heard' });
    } else if (type === 'clock') (this.gate ||= new NoteGate(this.sr)).clock(message.clock, message.tempo, now);
    else if (type === 'sync' && !message.then) this.place(message);
    else if (type === 'bypass' && (message.data?.bypassed ?? message.value)) this.second?.reset();
    else if (type === 'reset' || type === 'flush') { if (this.bypassed || this._quietFrames) this.second?.reset(); else this.second?.end(); }
  }

  /** The tape of engine 1 wanders with the song */
  place(sync) { if (sync && Number.isFinite(sync.beats)) this.song = sync; }

  /** Engine 1 */
  play(input, output, parameters) {
    const { gate, song } = this, echo = this.second ||= new Echo(this.sr), now = globalThis.currentFrame || 0, p = (name) => parameters[name][0], bpm = p('bpm');
    if (song) {
      echo.place((song.beats * 60) / bpm + (now - Math.round((song.time || 0) * this.sr)) / this.sr);
      this.song = null;
    }
    gate?.tell(echo, now, input[0].length);
    const s = this.values ??= {};
    s.time = stepOf({ tempoSync: p('tempoSync'), noteDivision: p('noteDivision'), timeLeft: p('timeLeft') }, bpm);
    s.model = Math.round(p('delayModel')); s.feedback = p('feedbackLeft'); s.pingPong = p('pingPong'); s.wet = p('wet'); s.width = p('width');
    s.direct = parameters.direct?.[0] ?? 1;
    s.highCut = p('filterFreq'); s.lowCut = p('lowCut'); s.duck = p('duck');
    // A tempo step can fall anywhere in a block. Live blocks and file blocks seldom start on the same sample.
    const tempos = parameters.bpm, last = tempos[tempos.length - 1];
    if (p('tempoSync') >= 0.5 && bpm !== last) {
      const at = tempos.findIndex((v) => v !== bpm);
      if (tempos[at] === last) {
        echo.process(input.map((x) => x.subarray(0, at)), output.map((x) => x.subarray(0, at)), s);
        s.time = stepOf({ tempoSync: 1, noteDivision: p('noteDivision') }, last);
        echo.process(input.map((x) => x.subarray(at)), output.map((x) => x.subarray(at)), s);
        return;
      }
    }
    echo.process(input, output, s);
  }

  random() {
    let x = this.seed;
    x ^= x << 13;
    x ^= x >>> 17;
    this.seed = x ^ (x << 5);
    return this.seed / 2147483648;
  }

  // Audition only. Keep the delay running underneath so its tail is there when we return.
  process(inputs, outputs, parameters) {
    const running = this.render(inputs, outputs, parameters);
    if ((!this.listen && !this.plain) || !inputs[0][0]) return running;
    const output = outputs[0], step = 1 / (0.01 * this.sr);
    for (let i = 0; i < output[0].length; i++) {
      this.match += Math.max(-step, Math.min(step, this.goalGain - this.match));
      this.plain += Math.max(-step, Math.min(step, this.listen - this.plain));
      for (let c = 0; c < output.length; c++) {
        const dry = (inputs[0][c] || inputs[0][0])[i] * this.match;
        output[c][i] += this.plain * (dry - output[c][i]);
      }
    }
    return running;
  }

  render(inputs, outputs, parameters) {
    const [input] = inputs, [output] = outputs, to = parameters.engine?.[0] >= 0.5 ? 1 : 0;
    if (this.share < 0) this.share = to;
    if (this.bypassed || !input[0] || !output[0] || (!to && !this.share)) return this.first(inputs, outputs, parameters);
    if (this.share === 1 && to) {
      this.meter(input[0], input[1] || input[0]);
      this.play(input, output, parameters);
      return true;
    }
    // From one engine to the other: both play for 20 ms. The new one starts in the middle of a sound
    if (!this.second) { this.second = new Echo(this.sr); this.second.lead = 0; }
    const other = this.other ??= [new Float32Array(BLOCK), new Float32Array(BLOCK)], step = (to ? 1 : -1) / (0.02 * this.sr), from = this.share;
    this.first(inputs, [other], parameters);
    this.play(input, output, parameters);
    for (let c = 0; c < output.length; c++) {
      this.share = from;
      for (let i = 0; i < output[c].length; i++) {
        this.share = Math.max(0, Math.min(1, this.share + step));
        output[c][i] = other[c][i] + (output[c][i] - other[c][i]) * smooth(this.share);
      }
    }
    if (this.share === 0) this.second = null;
    if (this.share === 1) this.reset();
    return true;
  }

  /** Engine 0 */
  first(inputs, outputs, parameters) {
    const [inL, inR = inL] = inputs[0];
    const [outL, outR] = outputs[0];
    if (!inL || !outL) return true;
    const frames = inL.length;
    if (this.bypassed) {
      for (let i = 0; i < frames; i++) {
        outL[i] = finite(inL[i]);
        if (outR) outR[i] = finite(inR[i]);
      }
      return true;
    }

    const { sr, left, right } = this;
    this.used += frames;
    if (this.still(parameters) && frames === BLOCK && !this.stop) {
      this.meter(inL, inR);
      this.steady(inL, inR, outL, outR, this.calm);
      return true;
    }
    this.calm = null;
    const p = name => parameters[name]?.[0] ?? this.settings[name] ?? DEFAULTS[name];
    this.model = whole(p('delayModel'), this.model);
    this.note = whole(p('noteDivision'), this.note);
    this.sync = whole(p('tempoSync'), this.sync);
    this.timing = whole(p('timing'), this.timing);
    const legacy = !this.timing;
    const glide = this.model !== 0;
    const syncTime = this.sync ? BEATS[this.note] * 60 / p('bpm') : 0;
    const diffusion = p('diffusion');
    left.setTime(Math.min(6, syncTime || p('timeLeft')) * sr, glide, diffusion > 0, legacy);
    right.setTime(Math.min(6, syncTime || p('timeRight')) * sr, glide, diffusion > 0, legacy);

    const mix = mixOf({ engine: 0, timing: this.timing, wet: p('wet') });
    const colour = [0, 1.5, 1.2, 0][this.model];
    const cutoff = Math.min(p('filterFreq'), [20000, 5000, 8000, 6000][this.model]);
    const sat = p('saturation');
    const wobble = p('wobble');
    const flutter = p('flutter');
    const oldG = diffusion ? 0.3 + 0.3 * diffusion : 0;
    // The two old stages boosted noise by this much. Restore it once, outside feedback.
    const compensation = oldG * oldG + 1 / (1 - oldG * oldG);
    const drive = 1 + 30 * (legacy ? sat : sat * sat);
    const warm = this.current && !this.satReady && sat > 0.0001;
    const target = {
      dry: mix.dry, wet: mix.wet, width: (1 - p('width')) / 2, ping: p('pingPong'),
      fbL: p('feedbackLeft'), fbR: p('feedbackRight'),
      pole: Math.exp(-TAU * cutoff / sr), colour,
      noise: this.model === 3 ? 0.0001 : 0,
      makeup: legacy ? compensation * (colour ? colour / Math.tanh(colour) : 1) : 1,
      diffusion: legacy ? oldG : 0.6 * Math.sqrt(diffusion),
      wobble: wobble * 0.0044 * sr, flutter: (1 - Math.exp(-10 * flutter)) * 0.00061 * sr,
      sat: !warm && sat > 0.0001 ? 1 : 0, drive
    };
    const v = this.current ??= { ...target };
    const step = this.step ??= { ...target };
    let moving = false;
    for (const key in target) {
      const gap = target[key] - v[key];
      if (Math.abs(gap) < 1e-8) {
        v[key] = target[key];
        step[key] = 0;
      } else {
        moving = true;
        step[key] = gap / (0.009 * sr);
      }
    }

    this.meter(inL, inR);
    const inc = TAU * (0.5 + 2.5 * wobble) / sr;
    const modulated = wobble || flutter || v.wobble || v.flutter;
    const fixed = !modulated && !glide && left.fade === 1 && right.fade === 1
      && Number.isInteger(left.time) && Number.isInteger(right.time)
      && !left.diffuse && !right.diffuse && !left.blend && !right.blend;
    const saturate = warm || target.sat || v.sat;
    if (fixed && !moving && !saturate && !this.stop && this.inputFade === 1) {
      this.satReady = false;
      return this.digital(inL, inR, outL, outR, v);
    }
    const [echoL, echoR] = this.echo;
    let at = this.at;
    let l = finite(left.filter);
    let r = finite(right.filter);
    const driveFrom = v.drive, satFrom = v.sat;
    const wetFrom = v.wet, dryFrom = v.dry, widthFrom = v.width;
    for (let i = 0; i < frames; i++) {
      if (moving) {
        v.ping += step.ping;
        v.fbL += step.fbL;
        v.fbR += step.fbR;
        v.pole += step.pole;
        v.colour += step.colour;
        v.noise += step.noise;
        v.makeup += step.makeup;
        v.diffusion += step.diffusion;
        v.wobble += step.wobble;
        v.flutter += step.flutter;
      }
      let wow = 0, drift = 0;
      if (modulated) {
        this.phase = (this.phase + inc) % TAU;
        wow = Math.sin(this.phase) * v.wobble;
        if (++this.tick === this.flutterPeriod) {
          this.tick = 0;
          this.goal = this.random();
        }
        const k = this.flutterPole;
        this.flutter1 += k * (this.goal - this.flutter1);
        this.flutter2 += k * (this.flutter1 - this.flutter2);
        this.flutter3 += k * (this.flutter2 - this.flutter3);
        drift = this.flutter3 * v.flutter;
      }
      let x = left.sample(at, drift + wow, glide, v.diffusion);
      let y = right.sample(at, drift - wow, glide, v.diffusion);
      if (v.colour > 0.001) {
        x = fastTanh(x * v.colour) / v.colour;
        y = fastTanh(y * v.colour) / v.colour;
      }
      l = x + v.pole * (l - x);
      r = y + v.pole * (r - y);
      if (this.inputFade < 1) this.inputFade = Math.min(1, this.inputFade + 1 / (0.01 * sr));
      const a = finite(inL[i]) * this.inputFade, b = finite(inR[i]) * this.inputFade;
      const pp = v.ping;
      left.buffer[at] = a + (b - a) * pp * 0.5 + clamp(l * v.fbL * (1 - pp) + r * v.fbR * pp * 0.9);
      right.buffer[at] = b * (1 - pp) + clamp(r * v.fbR * (1 - pp) + l * v.fbL * pp * 0.9);
      if (++at === left.buffer.length) at = 0;
      // BBD hiss follows the signal and never recirculates.
      const hiss = v.noise ? this.random() * v.noise * Math.min(1, 10 * (Math.abs(l) + Math.abs(r))) : 0;
      echoL[i] = l * v.makeup + hiss;
      echoR[i] = r * v.makeup + hiss;
    }
    left.filter = l;
    right.filter = r;
    this.at = at;

    if (saturate) {
      const trim = 0.2 / Math.tanh(driveFrom * 0.2);
      for (let ch = 0; ch < 2; ch++) {
        const os = this.over[ch];
        const clean = this.echo[ch];
        if (!this.satReady) { os.reset(); this.late[ch].reset(); }
        const high = this.quick ? this.saturated : os.up(clean), half = this.quick ? 1 : 0.5;
        if (this.quick) high.set(this.late[ch].push(clean).subarray(0, frames));
        for (let i = 0; i < high.length; i++) {
          const gain = driveFrom + (i + 1) * half * step.drive;
          const scale = step.drive ? 0.2 / fastTanh(0.2 * gain) : trim;
          high[i] = fastTanh(high[i] * gain) * scale;
        }
        if (!this.quick) os.down(this.saturated);
        for (let i = 0; i < frames; i++) {
          const blend = smooth(satFrom + (i + 1) * step.sat);
          clean[i] += blend * (this.saturated[i] - clean[i]);
        }
      }
    }
    this.satReady = Boolean(saturate);
    const stopping = this.stop > 0;
    for (let i = 0; i < frames; i++) {
      const dry = dryFrom + (i + 1) * step.dry;
      let gain = wetFrom + (i + 1) * step.wet;
      if (stopping) {
        this.stop = Math.max(0, this.stop - 1 / (0.01 * sr));
        gain *= smooth(this.stop);
      }
      const cross = (echoR[i] - echoL[i]) * (widthFrom + (i + 1) * step.width);
      outL[i] = finite(inL[i]) * dry + (echoL[i] + cross) * gain;
      if (outR) outR[i] = finite(inR[i]) * dry + (echoR[i] - cross) * gain;
    }
    if (moving) {
      v.wet += frames * step.wet;
      v.dry += frames * step.dry;
      v.width += frames * step.width;
      v.sat += frames * step.sat;
      v.drive += frames * step.drive;
    }
    if (!Number.isFinite(l + r + outL[frames - 1])) {
      this.reset();
      outL.fill(0);
      outR?.fill(0);
    } else if (stopping && !this.stop) {
      this.reset();
      // A still-running source must not put a step into the empty line.
      this.inputFade = 0;
    } else if (!moving && !warm && !v.noise && this.inputFade === 1 && this.current) {
      const reach = Math.abs(v.wobble) + Math.abs(v.flutter);
      // Whole taps go to digital()
      const whole = !modulated && !glide && !saturate && !left.blend && !right.blend && Number.isInteger(left.time) && Number.isInteger(right.time);
      if (!whole && settled(left, glide, reach) && settled(right, glide, reach)) this.calm = { v, glide, inc, modulated, saturate };
    }
    return true;
  }

  /** Is every setting what it was in the last block, and did nothing move then? */
  still(parameters) {
    const seen = this.seen ??= new Float64Array(NAMES.length).fill(NaN);
    let same = this.calm !== null;
    for (let i = 0; i < NAMES.length; i++) {
      const value = parameters[NAMES[i]]?.[0];
      if (value !== seen[i]) { seen[i] = value; same = false; }
    }
    if (!same) this.calm = null;
    return same;
  }

  /** The same echoes to the last bit, at half the work: they are all older than a block. */
  steady(inL, inR, outL, outR, { v, glide, inc, modulated, saturate }) {
    const { left, right, at, flutterPole: k, flutterPeriod } = this;
    if (modulated) {
      const { quick } = this, c = Math.cos(inc), s = Math.sin(inc);
      let { phase, tick, goal, flutter1, flutter2, flutter3 } = this;
      let sin = Math.sin(phase), cos = Math.cos(phase);
      for (let i = 0; i < BLOCK; i++) {
        phase += inc;
        if (phase >= TAU) phase -= TAU;
        if (quick) {
          // Turned on from the sample before
          const last = sin;
          sin = last * c + cos * s;
          cos = cos * c - last * s;
        } else sin = Math.sin(phase);
        const wow = sin * v.wobble;
        if (++tick === flutterPeriod) {
          tick = 0;
          goal = this.random();
        }
        flutter1 += k * (goal - flutter1);
        flutter2 += k * (flutter1 - flutter2);
        flutter3 += k * (flutter2 - flutter3);
        const drift = flutter3 * v.flutter;
        WAY_L[i] = drift + wow;
        WAY_R[i] = drift - wow;
      }
      Object.assign(this, { phase, tick, goal, flutter1, flutter2, flutter3 });
    } else {
      WAY_L.fill(0);
      WAY_R.fill(0);
    }
    follow(left, at, WAY_L, X, glide, v.diffusion);
    follow(right, at, WAY_R, Y, glide, v.diffusion);
    const { colour, pole, fbL, fbR, ping: pp, makeup } = v, stay = 1 - pp;
    if (colour > 0.001) {
      for (let i = 0; i < BLOCK; i++) {
        X[i] = fastTanh(X[i] * colour) / colour;
        Y[i] = fastTanh(Y[i] * colour) / colour;
      }
    }

    const [echoL, echoR] = this.echo, lineL = left.buffer, lineR = right.buffer, n = lineL.length;
    let l = finite(left.filter), r = finite(right.filter), to = at;
    for (let i = 0; i < BLOCK; i++) {
      const x = X[i], y = Y[i];
      l = x + pole * (l - x);
      r = y + pole * (r - y);
      const a = finite(inL[i]), b = finite(inR[i]);
      lineL[to] = a + (b - a) * pp * 0.5 + clamp(l * fbL * stay + r * fbR * pp * 0.9);
      lineR[to] = b * stay + clamp(r * fbR * stay + l * fbL * pp * 0.9);
      if (++to === n) to = 0;
      echoL[i] = l * makeup;
      echoR[i] = r * makeup;
    }
    left.filter = l;
    right.filter = r;
    this.at = to;

    if (saturate) {
      const { drive } = v, trim = 0.2 / Math.tanh(drive * 0.2);
      for (let ch = 0; ch < 2; ch++) {
        const os = this.over[ch], clean = this.echo[ch], wet = this.saturated;
        if (this.quick) {
          const late = this.late[ch].push(clean);
          for (let i = 0; i < BLOCK; i++) clean[i] = fastTanh(late[i] * drive) * trim;
          continue;
        }
        const high = os.up(clean);
        for (let i = 0; i < high.length; i++) high[i] = fastTanh(high[i] * drive) * trim;
        os.down(wet);
        for (let i = 0; i < BLOCK; i++) clean[i] += wet[i] - clean[i];
      }
    }
    const { dry, wet, width } = v;
    for (let i = 0; i < BLOCK; i++) {
      const cross = (echoR[i] - echoL[i]) * width;
      outL[i] = finite(inL[i]) * dry + (echoL[i] + cross) * wet;
      if (outR) outR[i] = finite(inR[i]) * dry + (echoR[i] - cross) * wet;
    }
    if (!Number.isFinite(l + r + outL[BLOCK - 1])) {
      this.reset();
      outL.fill(0);
      outR?.fill(0);
    }
  }

  // Static integer taps need neither interpolation nor a second pass for the shaper.
  digital(inL, inR, outL, outR, v) {
    const { left, right } = this;
    const a = left.buffer, b = right.buffer;
    const { ping, fbL, fbR, pole, width, dry, wet } = v;
    let at = this.at;
    let iL = at - left.time, iR = at - right.time;
    if (iL < 0) iL += a.length;
    if (iR < 0) iR += b.length;
    let l = finite(left.filter), r = finite(right.filter);
    for (let i = 0; i < inL.length; i++) {
      const x = finite(inL[i]), y = finite(inR[i]);
      const u = finite(a[iL]), w = finite(b[iR]);
      l = u + pole * (l - u);
      r = w + pole * (r - w);
      a[at] = x + (y - x) * ping * 0.5 + clamp(l * fbL * (1 - ping) + r * fbR * ping * 0.9);
      b[at] = y * (1 - ping) + clamp(r * fbR * (1 - ping) + l * fbL * ping * 0.9);
      if (++iL === a.length) iL = 0;
      if (++iR === b.length) iR = 0;
      if (++at === a.length) at = 0;
      const cross = (r - l) * width;
      outL[i] = x * dry + (l + cross) * wet;
      if (outR) outR[i] = y * dry + (r - cross) * wet;
    }
    left.filter = l;
    right.filter = r;
    this.at = at;
    return true;
  }

  /** Input peaks for the window's display, about 47 times a second. */
  meter(inL, inR) {
    for (let i = 0; i < inL.length; i += 2) {
      const l = Math.abs(finite(inL[i]));
      const r = Math.abs(finite(inR[i]));
      if (l > this._meterL) this._meterL = l;
      if (r > this._meterR) this._meterR = r;
    }
    if (++this._meterBlocks < 8) return;
    this.port.postMessage({ type: 'input', left: this._meterL, right: this._meterR });
    this._meterBlocks = 0;
    this._meterL = 0;
    this._meterR = 0;
  }
}

const NAMES = ModernDelayProcessor.parameterDescriptors.map(p => p.name).filter(name => name !== 'direct');
const DEFAULTS = Object.fromEntries(ModernDelayProcessor.parameterDescriptors.map(p => [p.name, p.defaultValue]));

registerProcessor('modern-delay-processor', gated(ModernDelayProcessor, { hold: 7 }));
