/**
 * Transient designer
 *
 * Tells the attack of a sound from its sustain and gives each its own gain.
 * Works on the whole sound, or on one band (low, mid, high) and leaves the rest alone.
 *
 * That is `engine` 0, the sound of projects from before 2027. With `engine` 1 `attack` pushes hits, `tail`, `ring`, `top` and
 * `output` do the rest and nothing is chosen by band: see ../transient/shaper.js. It is late by latencyOf() samples.
 *
 * Posts { type: 'shape', level, gain }: for each of the last 8 blocks, the peak that
 * came in (linear, of the band being shaped) and the gain applied to it.
 */
import { gated } from '../idle-gate.js';
import { SongClock } from '../song-clock.js';
import { Shaper } from '../transient/shaper.js';

const { abs, exp, floor, max, min, pow, sin, PI } = Math;
const FLOOR = 10 ** (-90 / 20); // nothing below it counts as a hit or is lifted
// A hit is a peak that stands out from where the peaks have been, whatever the level. Noise, chords and
// bass notes that stand stay within FROM.
const FROM = 1.25;
const FULL = 1.7;
const ATTACK = ['attack', 'lowAttack', 'midAttack', 'highAttack'];
const SUSTAIN = ['sustain', 'lowSustain', 'midSustain', 'highSustain'];
const coeff = (hz, rate) => 2 * sin(PI * min(hz, rate / 2.2) / rate);
const LATE = 0.05; // seconds a processor may have slept through the silence at the beginning of a recording
const REPORT = 8; // blocks per message

const db = (name) => ({ name, defaultValue: 0, minValue: -12, maxValue: 12, automationRate: 'k-rate' });

class TransientDesignerProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      db('attack'),
      db('sustain'),
      { name: 'mix', defaultValue: 1.0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'frequencyTargeting', defaultValue: 0, minValue: 0, maxValue: 3, automationRate: 'k-rate' }, // 0 whole sound, 1 low, 2 mid, 3 high
      db('lowAttack'),
      db('lowSustain'),
      db('midAttack'),
      db('midSustain'),
      db('highAttack'),
      db('highSustain'),
      { name: 'lowCrossover', defaultValue: 200, minValue: 50, maxValue: 1000, automationRate: 'k-rate' },
      { name: 'highCrossover', defaultValue: 5000, minValue: 2000, maxValue: 15000, automationRate: 'k-rate' },
      { name: 'engine', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'tail', defaultValue: 0, minValue: 0, maxValue: 2000, automationRate: 'k-rate' }, // ms after a hit where its tail ends, 0 leaves it
      { name: 'ring', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }, // share of its fall that is taken back
      { name: 'output', defaultValue: 0, minValue: -12, maxValue: 12, automationRate: 'k-rate' },
      { name: 'top', defaultValue: 24, minValue: -48, maxValue: 24, automationRate: 'k-rate' } // dBFS where pushed hits end
    ];
  }

  constructor() {
    super();
    this.sampleRate = globalThis.sampleRate || 48000;
    this.shaper = null; // engine 1
    this.song = new SongClock(this.sampleRate);
    this.score = [];
    this.told = 0; // frame up to which the notes have been told
    this.plain = { on: 0, share: 0, gain: 1, step: 1 / (0.01 * this.sampleRate) }; // what came in is heard instead, faded over 10 ms
    this.waits = null; // it has to wait as long as engine 1 does
    this.port.onmessage = ({ data }) => this.receive(data);
    this.state = [0, 1].map(() => ({ peak: 0, slow: 0, amount: 0, low: 0, high: 0 }));
    const follow = seconds => 1 - exp(-1 / (this.sampleRate * seconds));
    this.decay = 1 - follow(0.1); // longer than a cycle of the lowest bass
    this.catchUp = follow(0.012); // how long a hit stays a hit
    this.toAttack = follow(0.0005);
    this.toSustain = follow(0.005);
    this.turn = follow(0.02); // a knob that is turned
    this.attack = 0; // linear gains as they stand; 0 before the first block
    this.sustain = 0;
    this.level = new Float32Array(REPORT);
    this.gain = new Float32Array(REPORT);
    this.block = 0;
    this.shape = { type: 'shape', level: this.level, gain: this.gain };
  }

  /**
   * What sounds set by themselves need, from TransientEffect.js. Without any of it every hit follows the parameters.
   *   sounds  { sounds: [{ id, attack dB, tail ms, ring, levels, ends } or { id, follows: true, levels, ends }] | null, score: [{ beat, sound, louder }] | undefined, strangers }
   *   clock   { clock } as followInsert gives it, `tempo`: the map of a song that moves its tempo, null: it keeps one
   *   before  { on, gain }: the sound as it came in, for listening only. `gain`: a factor that makes it as loud as it is with the effect
   */
  receive({ type, sounds, score, strangers, clock, tempo, on, gain }) {
    const now = globalThis.currentFrame || 0;
    if (type === 'sounds') {
      this.shaper ||= new Shaper(this.sampleRate);
      this.shaper.know(sounds?.map((sound) => ({ ...sound, tail: sound.tail / 1000 })), strangers);
      if (score) this.score = score;
      this.port.postMessage({ type: 'heard' });
    } else if (type === 'clock') {
      if (tempo !== undefined && tempo !== this.song.tempo) this.song.setTempo(tempo, now);
      if (this.song.set(clock, now)) { this.shaper?.forget(); this.told = now; }
    } else if (type === 'before') { this.plain.on = on ? 1 : 0; if (on) this.plain.gain = Number.isFinite(gain) ? gain : 1; }
  }

  /** The sound as it came in, over what has been made of it. Only a window asks for it, so no file ever holds it. */
  compare(input, output, late) {
    const { plain } = this;
    if (late && !this.waits) this.waits = [0, 1].map(() => ({ line: new Float32Array(late + 1), at: 0 }));
    const heard = plain.on || plain.share > 0, channels = min(input.length, output.length, 2), from = plain.share;
    for (let ch = 0; ch < channels; ch++) {
      const wait = late ? this.waits[ch] : null, x = input[ch], y = output[ch];
      let share = from;
      for (let i = 0; i < x.length; i++) {
        let dry = Number.isFinite(x[i]) ? x[i] : 0;
        if (wait) { wait.line[wait.at] = dry; wait.at = wait.at === late ? 0 : wait.at + 1; dry = wait.line[wait.at]; }
        if (!heard) continue;
        share = min(1, max(0, share + (plain.on ? plain.step : -plain.step)));
        y[i] += (dry * plain.gain - y[i]) * share;
      }
      if (heard && ch === channels - 1) plain.share = share;
    }
  }

  /** The notes that begin with this block */
  tell(frames) {
    const now = globalThis.currentFrame || 0, { shaper, score } = this;
    if (shaper.sounds.length) this.song.each(score, max(this.told, now - floor(LATE * this.sampleRate)), now + frames, ({ sound, louder }, frame) => shaper.note(sound, louder, frame - now));
    this.told = now + frames;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input[0] || !output || !output[0]) return true;

    if (parameters.engine[0] >= 0.5) {
      this.shaper ||= new Shaper(this.sampleRate);
      this.tell(input[0].length);
      this.shaper.process(input, output, { attack: parameters.attack[0], tail: parameters.tail[0] / 1000, ring: parameters.ring[0], mix: parameters.mix[0], output: parameters.output[0], top: parameters.top[0] });
      this.compare(input, output, this.shaper.delay);
      return true;
    }

    const target = floor(parameters.frequencyTargeting[0]);
    const attackGain = pow(10, parameters[ATTACK[target]][0] / 20);
    const sustainGain = pow(10, parameters[SUSTAIN[target]][0] / 20);
    const mix = min(1, max(0, parameters.mix[0]));
    const lowCoeff = coeff(parameters.lowCrossover[0], this.sampleRate);
    const highCoeff = coeff(parameters.highCrossover[0], this.sampleRate);
    const { decay, catchUp, toAttack, toSustain, turn } = this;
    if (!this.attack) {
      this.attack = attackGain;
      this.sustain = sustainGain;
    }
    const attackFrom = this.attack;
    const sustainFrom = this.sustain;

    let peak = 0;
    let peakGain = 1;
    const channels = min(input.length, output.length, 2);
    for (let ch = 0; ch < channels; ch++) {
      const from = input[ch];
      const to = output[ch];
      const s = this.state[ch];
      let { peak: crest, slow, amount, low, high } = s;
      let attack = attackFrom;
      let sustain = sustainFrom;

      for (let i = 0; i < from.length; i++) {
        const x = Number.isFinite(from[i]) ? from[i] : 0;
        low += lowCoeff * (x - low);
        const top = x - high;
        high += highCoeff * top;
        const part = target === 0 ? x : target === 1 ? low : target === 2 ? x - low - top : top;

        const level = abs(part);
        crest = max(level, crest * decay);
        slow = min(crest, slow + (crest - slow) * catchUp);
        const hit = crest < FLOOR ? 0 : min(1, max(0, (crest / slow - FROM) / (FULL - FROM)));
        amount += (hit - amount) * (hit > amount ? toAttack : toSustain);
        attack += (attackGain - attack) * turn;
        sustain += (sustainGain - sustain) * turn;
        const rest = crest < FLOOR ? min(1, sustain) : sustain;

        const gain = rest + (attack - rest) * amount;
        const applied = 1 + (gain - 1) * mix;
        to[i] = applied === 1 ? x : x + part * (applied - 1);
        if (level > peak) { peak = level; peakGain = applied; }
      }

      s.peak = crest < 1e-20 ? 0 : crest;
      s.slow = slow < 1e-20 ? 0 : slow;
      s.amount = amount < 1e-9 ? 0 : amount;
      this.attack = abs(attack - attackGain) < 1e-6 ? attackGain : attack;
      this.sustain = abs(sustain - sustainGain) < 1e-6 ? sustainGain : sustain;
      s.low = abs(low) < 1e-20 ? 0 : low;
      s.high = abs(high) < 1e-20 ? 0 : high;
    }

    if (this.plain.on || this.plain.share > 0) this.compare(input, output, 0);
    this.level[this.block] = peak;
    this.gain[this.block] = peakGain;
    if (++this.block === REPORT) {
      this.block = 0;
      this.port.postMessage(this.shape);
    }
    return true;
  }
}

registerProcessor('transient-designer-processor', gated(TransientDesignerProcessor));
