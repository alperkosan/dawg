/**
 * One sound of Buğu, causal: the played sound goes in, four layers come out.
 *
 *   near  the note itself, lightly coloured        far   the same note from a distance
 *   echo  repeats locked to the tempo              room  the space, wet only
 *
 * How much of each is heard is decided outside (gains), so moving the distance needs nothing here. The fifth layer,
 * the breath, comes from the future of the notes and is made in the worker (swell.js); the sixth, the air, in ambience.js.
 *
 * Every sound has the same latency, latencyOf(rate), so switching never moves the song.
 */
import { BLOCK, Unit, stereo } from './engines.js';

const TAU = 2 * Math.PI;
const FILTER = 31; // samples, the oversampling of the filter and of the saturator
const FLUTTER = 0.7; // the most a sound may use: beyond this the wobble of the record needs more room
export const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
export const db = (x) => 10 ** (x / 20);

const bendRoom = (rate) => Math.ceil(0.0062 * rate) + 4;
const recordLatency = (flutter, rate) => 8 + Math.round(0.0003 * flutter * rate) + FILTER + 2;
const middleRoom = (rate) => FILTER + recordLatency(FLUTTER, rate);
export const latencyOf = (rate) => bendRoom(rate) + middleRoom(rate) + FILTER;

/** 0..1, the same for the same place in the song. */
export function dice(i, s = 0) {
  let h = Math.imul(i * 7919 + s * 104729 + 13, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** 12 dB per octave, in place, both sides. */
export class Cut {
  constructor(rate) { this.rate = rate; this.state = new Float64Array(4); this.hz = 0; }

  set(hz, top = false) {
    this.on = top ? hz < 19000 && hz > 0 : hz > 21;
    if (hz === this.hz && top === this.top) return;
    this.hz = hz;
    this.top = top;
    const w = (TAU * Math.min(hz, this.rate * 0.45)) / this.rate, c = Math.cos(w), alpha = Math.sin(w) / Math.SQRT2, a0 = 1 + alpha;
    this.b1 = (top ? 1 - c : -(1 + c)) / a0;
    this.b0 = Math.abs(this.b1) / 2;
    this.a1 = (-2 * c) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  clear() { this.state.fill(0); }

  run(x) {
    if (!this.on) return x;
    const { b0, b1, a1, a2, state } = this, [left, right] = x;
    let p = state[0], q = state[1], r = state[2], s = state[3];
    for (let i = 0; i < left.length; i++) {
      const v = left[i], w = right[i], l = b0 * v + p, u = b0 * w + r;
      p = b1 * v - a1 * l + q;
      r = b1 * w - a1 * u + s;
      q = b0 * v - a2 * l;
      s = b0 * w - a2 * u;
      left[i] = l;
      right[i] = u;
    }
    [p, q, r, s].forEach((value, i) => { state[i] = Math.abs(value) < 1e-20 ? 0 : value; });
    return x;
  }
}

/** Whole samples of delay, both sides. */
export class Wait {
  constructor(room) {
    this.size = 2 ** Math.ceil(Math.log2(room + BLOCK + 8));
    this.mask = this.size - 1;
    this.ring = stereo(this.size);
    this.at = 0;
    this.out = stereo();
  }

  clear() { this.ring[0].fill(0); this.ring[1].fill(0); }

  /** Always a whole block, so it never runs over the end. */
  write(x) {
    const { at, mask, ring } = this;
    ring[0].set(x[0], at);
    ring[1].set(x[1], at);
    this.at = (at + BLOCK) & mask;
  }

  run(x, samples) {
    this.write(x);
    const { mask, ring, out } = this, from = (this.at - BLOCK - samples) & mask, [left, right] = ring, [l, r] = out;
    if (from + BLOCK <= this.size) for (let i = 0; i < BLOCK; i++) { l[i] = left[from + i]; r[i] = right[from + i]; }
    else for (let i = 0; i < BLOCK; i++) { l[i] = left[(from + i) & mask]; r[i] = right[(from + i) & mask]; }
    return out;
  }
}

const NOTHING = stereo();
function silent([left, right]) {
  for (let i = 0; i < BLOCK; i++) if (Math.abs(left[i]) > 1e-6 || Math.abs(right[i]) > 1e-6) return false;
  return true;
}

/** Sine and cosine that go on in even steps. Set anew for every block, so nothing adds up. */
class Turn {
  set(angle, step) {
    this.sin = Math.sin(angle);
    this.cos = Math.cos(angle);
    this.s = Math.sin(step);
    this.c = Math.cos(step);
  }

  next() {
    const { sin, cos, s, c } = this;
    this.sin = sin * c + cos * s;
    this.cos = cos * c - sin * s;
  }
}

/** Echo and room of the chords. Two of them take turns, so a new chord starts with a clean space while the old one fades. */
class Space {
  constructor() { this.feed = stereo(); this.open = 0; this.fade = 0; this.idle = true; }
}

let chains = 0;

export class Chain {
  constructor(rate) {
    this.rate = rate;
    this.number = chains++;
    this.bend = new Wait(bendRoom(rate));
    this.pad = new Wait(middleRoom(rate));
    this.align = new Wait(FILTER);
    this.low = new Cut(rate);
    this.traceLow = new Cut(rate);
    this.octaveLow = new Cut(rate);
    this.units = {};
    this.used = new Set();
    this.spaces = [new Space(), new Space()];
    this.entry = stereo();
    this.mid = stereo();
    this.bent = stereo();
    this.levels = new Float64Array(BLOCK); // of the trace, sample by sample
    this.near = stereo();
    this.far = stereo();
    this.echo = stereo();
    this.room = stereo();
    this.hits = new Float32Array(BLOCK);
    this.ducks = new Float32Array(BLOCK);
    this.turns = [new Turn(), new Turn()];
  }

  _install([name, id, values]) {
    this.used.add(id);
    const unit = this.units[id];
    if (!unit) { this.units[id] = new Unit(name, values); return; }
    unit.set(values);
    unit.clear();
  }

  /** The engines a sound needs: [engine, place, values]. */
  _plan({ colour: C, motion: M, trace: T }, bpm) {
    const { slow, octave } = M, flutter = Math.min(FLUTTER, M.flutter ?? (M.bend || 0) * 0.3), plan = [];
    if (slow) plan.push(['halftime', 'slow', this._slow(slow, bpm)]);
    // The quick method: 21 ms late instead of 85, and it starts from the sound before the tape bend, which waits anyway
    if (octave) plan.push(['pitch-shifter', 'octave', { pitchAlgorithm: 0, pitch: octave.semitones, wet: 1 }]);
    if (C.heat > 0.01) plan.push(['saturator', 'heat', { distortion: C.heat, wet: 0.35 + 0.5 * C.heat, tone: C.tone ?? 0, oversampling: 2 }]);
    if (M.flutter > 0.005 || C.dust > 0.01 || C.wear > 0.05) {
      plan.push(['vinyl', 'record', { wet: 1, wear: C.wear ?? 0.12, wow: 0, flutter, crackle: C.dust ?? 0, hiss: (C.dust ?? 0) * 0.7, follow: 0.6 }]);
    }
    if (M.chorus > 0.01) plan.push(['stardust-chorus', 'chorus', { rate: M.chorusRate ?? 0.45, depth: M.chorusDepth ?? 0.55, delayTime: 11, voices: 4, stereoWidth: 0.8, wet: M.chorus }]);
    if (M.phaser > 0.01) plan.push(['vortex-phaser', 'phaser', { rate: bpm / 60 / 8, depth: 0.7, stages: 6, feedback: 0.35, wet: M.phaser }]);
    if (C.grain > 0.01) {
      plan.push(['arcade-crusher', 'grain', {
        bitDepth: C.bits ?? 11, sampleRateReduction: 1 + (C.hold ?? 2) * C.grain, crush: 0.05 + 0.2 * C.grain, wet: Math.min(1, C.grain * 1.3), highCut: 9000,
      }]);
    }
    plan.push(['tidal-filter', 'nearTop', { cutoff: C.near ?? 12000, resonance: 0.12, filterModel: 0 }]);
    plan.push(['tidal-filter', 'farTop', { cutoff: C.far, resonance: C.resonance ?? 0.2, filterModel: C.filter ?? 0 }]);
    for (const side of [0, 1]) {
      if (T.echo) plan.push(['modern-delay', `echo${side}`, this._echo(T.echo, bpm)]);
      if (T.room) plan.push(['modern-reverb', `room${side}`, this._room(T.room, T.low)]);
    }
    return plan;
  }

  _settle(recipe) {
    const { colour: C, motion: M, trace: T } = recipe;
    this.recipe = recipe;
    this.low.set(C.low ?? 90);
    this.traceLow.set(T.low ?? 220);
    this.octaveLow.set(M.octave?.low || 0);
    this.lag = (this.used.has('heat') ? FILTER : 0) + (this.used.has('record') ? recordLatency(Math.min(FLUTTER, M.flutter ?? (M.bend || 0) * 0.3), this.rate) : 0);
  }

  /** The same sound with other values, while it plays. False when it needs other engines: then it has to be prepared. */
  adjust(recipe, bpm) {
    const plan = this._plan(recipe, bpm);
    if (plan.length !== this.used.size || plan.some(([, id]) => !this.used.has(id))) return false;
    for (const [, id, values] of plan) this.units[id].set(values);
    this._settle(recipe);
    return true;
  }

  /**
   * Takes on a sound, one engine per step, because each of them needs memory: an audio thread cannot do it all in one block.
   * for (const _ of chain.prepare(recipe, bpm));   where there is no hurry
   */
  * prepare(recipe, bpm) {
    this.used.clear();
    for (const engine of this._plan(recipe, bpm)) { this._install(engine); yield; }
    this._settle(recipe);
    for (const part of [this.bend, this.pad, this.align, this.low, this.traceLow, this.octaveLow]) part.clear();
    this.spaces.forEach((space, side) => Object.assign(space, { open: side ? 0 : 1, fade: side ? 0 : 1, idle: Boolean(side), stale: 0 }));
    this.space = this.wobble = this.hit = 0;
    this.open = 1; // 0: something is already sounding when this chain comes in, so it lets it in softly
    this.stroke = null;
    this.since = Infinity; // frames since the last stroke was heard
    this.duck = 1;
    this.chords = [];
    this.strokes = [];
    this.first = this.shown = 0; // frames of silence at the end of the first engines, and of the note itself
  }

  _slow({ rate = 0.5, cycle, smooth = 45, pitch }, bpm) {
    return { rate, cycle, bpm, mix: 100, smoothing: smooth, analogWarmth: 15, ...(pitch === undefined ? {} : { pitchLock: 1, pitchShift: pitch, grainSize: 140 }) };
  }

  _echo(e, bpm) {
    return {
      tempoSync: 1, bpm, noteDivision: e.note, feedbackLeft: e.feedback, feedbackRight: e.feedback, pingPong: e.bounce ?? 0.8, wet: 1,
      filterFreq: e.high ?? 3800, wobble: e.wobble ?? 0.1, saturation: e.heat ?? 0.1, diffusion: e.diffusion ?? 0, delayModel: e.tape ? 1 : 0,
    };
  }

  _room(r, low) {
    return {
      wet: 1, size: r.size ?? 0.8, decay: r.decay, damping: r.damping ?? 0.4, preDelay: r.preDelay ?? 0.012, width: r.width ?? 1, lowCut: low ?? 220,
      highCut: r.high ?? 9000, shimmer: r.shimmer ?? 0, reverbAlgorithm: r.kind ?? 1, modDepth: r.motion ?? 0.4, diffusion: 0.9,
    };
  }

  tempo(bpm) {
    for (const id of ['slow', 'echo0', 'echo1']) if (this.used.has(id)) this.units[id].values.bpm[0] = Math.fround(bpm);
    if (this.used.has('phaser')) this.units.phaser.values.rate[0] = Math.fround(bpm / 480);
  }

  /** The song is at `beats` at `time`, where it was expected: only what counts in the tempo of the song has to know. */
  place(beats, time) { if (this.used.has('slow')) this.units.slow.tell({ type: 'sync', beats, time }); }

  /** The song is at `beats`, `seconds` after its beginning, when `time` reaches the input. Movements that turn freely start from there too, so an export repeats. */
  sync(beats, time, seconds) {
    if (this.used.has('slow')) this.units.slow.tell({ type: 'sync', beats, time });
    if (!this.used.has('chorus')) return;
    const { chorus } = this.units;
    const turns = (seconds + (globalThis.currentTime - time)) * chorus.values.rate[0];
    chorus.node.phase = turns - Math.floor(turns);
  }

  /**
   * One block. `events` belongs to the frames of this block at the input:
   *   strokes: [{ at, gap, seed }]  a note begins at frame `at` of the block; the next one comes `gap` frames later (0: not known)
   *   chords:  [at]                 the harmony changes
   * `beat` is the place in the song of the first frame, `perBeat` frames per beat.
   * `gone`: only the trace is still heard, `near` and `far` need not be right.
   */
  run(input, events, beat, perBeat, gone = false) {
    const { recipe, rate, used, units, mid, bent } = this;
    const { colour: C, motion: M, trace: T } = recipe;
    const bend = bendRoom(rate), middle = bend + middleRoom(rate), late = middle + FILTER;
    for (const s of events.strokes) this.strokes.push({ frame: s.at, gap: s.gap, seed: s.seed, bent: false });
    for (const at of events.chords) this.chords.push(at);

    let x = used.has('slow') ? units.slow.run(input) : input;
    if (this.open < 1) {
      for (let i = 0; i < BLOCK; i++) {
        this.open = Math.min(1, this.open + 1 / (0.025 * rate));
        const g = ease(this.open);
        this.entry[0][i] = x[0][i] * g;
        this.entry[1][i] = x[1][i] * g;
      }
      x = this.entry;
    }
    // Of a sound that has left only the trace is heard. The first engines rest as soon as nothing more comes out of them.
    const pause = 0.1 * rate, first = this.first <= pause;
    if (first) this._bend(x, bent, bend, M.bend || 0);
    let m = first ? bent : NOTHING;
    if (first && used.has('octave')) {
      const up = this.octaveLow.run(units.octave.run(x)), { dry = 1, level } = M.octave;
      for (let ch = 0; ch < 2; ch++) { const to = mid[ch], a = bent[ch], b = up[ch]; for (let i = 0; i < BLOCK; i++) to[i] = a[i] * dry + b[i] * level; }
      m = mid;
    }
    if (first && used.has('heat')) m = units.heat.run(m);
    if (first && gone) this.first = !used.has('slow') && silent(m) ? this.first + BLOCK : 0;
    if (!first) for (const id of ['octave', 'heat']) if (used.has(id)) units[id].rest();
    // Everything with a motor or a clock of its own goes on: the next sound that uses it finds it where it would be
    if (used.has('record')) m = units.record.run(m);
    if (used.has('chorus')) m = units.chorus.run(m);
    if (used.has('phaser')) m = units.phaser.run(m);
    m = this.pad.run(m, middle - bend - this.lag);

    const swing = M.swing || 0, pan = M.pan || 0, turn = M.swingBeats || 1, drops = C.drops || 0;
    if (swing || pan) {
      const [swings, pans] = this.turns, [l, r] = m, from = TAU * (beat - middle / perBeat) / turn;
      swings.set(from, TAU / perBeat / turn);
      pans.set(from / 4, TAU / perBeat / turn / 4);
      for (let i = 0; i < BLOCK; i++) {
        const level = 1 - swing * (0.5 - 0.5 * swings.cos), side = pan * pans.sin;
        l[i] *= side > 0 ? level * (1 - side) : level;
        r[i] *= side < 0 ? level * (1 + side) : level;
        swings.next();
        pans.next();
      }
    }
    if (drops) {
      let last = null, open = true;
      for (let i = 0; i < BLOCK; i++) {
        const t = (beat + (i - middle) / perBeat) * 4, step = Math.floor(t);
        if (step !== last) { last = step; open = dice(step, 9) >= drops * 0.22; }
        if (open) continue;
        const u = t - step, hole = 1 - 0.7 * ease(Math.min(u, 1 - u) * 6);
        m[0][i] *= hole;
        m[1][i] *= hole;
      }
    }
    this.low.run(m);
    this._envelopes(late, T, perBeat);
    if (!gone || this.shown <= pause) this._layers(m, C, beat - middle / perBeat);
    if (gone) this.shown = !used.has('grain') && !C.drift && silent(m) && silent(this.near) && silent(this.far) ? this.shown + BLOCK : 0;
    this._trace(this.align.run(m, FILTER), T, late, perBeat);

    for (const list of [this.strokes, this.chords]) {
      let keep = 0;
      for (const e of list) {
        const frame = (typeof e === 'number' ? e : e.frame) - BLOCK;
        if (frame + late < 0) continue;
        if (typeof e === 'number') list[keep++] = frame;
        else { e.frame = frame; list[keep++] = e; }
      }
      list.length = keep;
    }
  }

  /** Near and far are the same sound with the same movement; only the fog between them differs. `t`: its place in the song. */
  _layers(m, C, t) {
    const { units, used } = this, { farTop } = units, near = units.nearTop.run(m);
    if (C.drift) {
      farTop.values.cutoff[0] = Math.fround(Math.min(18000, Math.max(200, C.far * 2 ** (C.drift * (0.6 * Math.sin((TAU * t) / 16) + 0.4 * Math.sin((TAU * t) / 6.4))))));
    }
    const far = farTop.run(used.has('grain') ? units.grain.run(m) : m);
    const soft = C.soft || 0, narrow = C.narrow || 0, { hits } = this;
    const [nearL, nearR] = near, [farL, farR] = far, [toL, toR] = this.far;
    this.near[0].set(nearL);
    this.near[1].set(nearR);
    for (let i = 0; i < BLOCK; i++) {
      const hit = hits[i], keep = 1 - soft * hit, attack = hit * (0.3 - 0.12 * soft);
      let l = farL[i], r = farR[i];
      if (narrow) {
        const centre = ((l + r) / 2) * (1 - narrow), side = (l - r) / 2;
        l = centre + side;
        r = centre - side;
      }
      toL[i] = l * keep + nearL[i] * attack; // the attack melts, but does not get lost
      toR[i] = r * keep + nearR[i] * attack;
    }
  }

  /** Pitch slides between the notes and is back in place on every one of them, however much the tape bends. */
  _bend(x, out, room, amount) {
    const { bend, rate } = this;
    bend.write(x);
    const { ring, mask } = bend;
    const start = bend.at - BLOCK - room;
    if (!amount) {
      for (let ch = 0; ch < 2; ch++) for (let i = 0; i < BLOCK; i++) out[ch][i] = ring[ch][(start + i) & mask];
      return;
    }
    const { strokes } = this, [left, right] = ring, [outL, outR] = out, [slow, fast] = this.turns;
    let coming = 0, { wobble } = this;
    while (coming < strokes.length && strokes[coming].bent) coming++;
    const turn = (k) => {
      slow.set((TAU * k.slow * k.t) / rate, (TAU * k.slow) / rate);
      fast.set((TAU * k.fast * k.t) / rate, (TAU * k.fast) / rate);
    };
    if (this.stroke) turn(this.stroke);
    for (let i = 0; i < BLOCK; i++) {
      while (coming < strokes.length && strokes[coming].frame + room <= i) {
        const s = strokes[coming++];
        s.bent = true;
        const gap = s.gap || rate, seconds = gap / rate;
        this.stroke = {
          gap, t: 0, dir: dice(s.seed, 2) < 0.5 ? -1 : 1, depth: amount * Math.min(0.0062, 0.013 * seconds) * rate * (0.65 + 0.35 * dice(s.seed, 1)),
          slow: 0.5 + 0.45 * dice(s.seed, 3), fast: 1.1 + 0.7 * dice(s.seed, 4), known: s.gap > 0,
        };
        turn(this.stroke);
      }
      let goal = 0;
      const k = this.stroke;
      if (k) {
        const hold = k.known ? ease((k.gap - k.t) / Math.max(1, 0.36 * k.gap)) : 1;
        if (hold > 0) goal = k.dir * k.depth * hold * (0.72 * slow.sin + 0.28 * fast.sin);
        k.t++;
        slow.next();
        fast.next();
      }
      // A note that nobody announced may cut a slide short: never faster than a quarter tone or so
      wobble += Math.max(-0.12, Math.min(0.12, goal - wobble));
      const at = start + i + wobble, n = Math.floor(at), u = at - n;
      // The four weights of the curve through a, b, c and d serve both sides
      const wa = 0.5 * u * (u * (2 - u) - 1), wb = 1 + 0.5 * u * u * (3 * u - 5), wc = 0.5 * u * (1 + u * (4 - 3 * u)), wd = 0.5 * u * u * (u - 1);
      const i0 = (n - 1) & mask, i1 = n & mask, i2 = (n + 1) & mask, i3 = (n + 2) & mask;
      outL[i] = left[i0] * wa + left[i1] * wb + left[i2] * wc + left[i3] * wd;
      outR[i] = right[i0] * wa + right[i1] * wb + right[i2] * wc + right[i3] * wd;
    }
    this.wobble = wobble;
  }

  /** `hits`: 1 on a stroke, gone after a third of a second. `ducks`: the trace steps back while a note is struck. */
  _envelopes(late, T, perBeat) {
    const { rate, hits, ducks } = this;
    const floor = db(-(T.duck ?? 5)), length = (T.duckBeats ?? 0.5) * perBeat, fall = Math.exp(-1 / (0.055 * rate)), attack = (1 - floor) / 90;
    let next = 0;
    while (next < this.strokes.length && this.strokes[next].heard) next++;
    let level = this.hit || 0;
    for (let i = 0; i < BLOCK; i++) {
      while (next < this.strokes.length && this.strokes[next].frame + late <= i) {
        this.strokes[next++].heard = true;
        this.since = 0;
        level = 1;
      }
      hits[i] = this.since < 0.35 * rate ? level : 0;
      level *= fall;
      const goal = floor + (1 - floor) * ease(this.since / length);
      this.duck += Math.max(-attack, goal - this.duck);
      ducks[i] = this.duck;
      this.since++;
    }
    this.hit = level;
  }

  _trace(input, T, late, perBeat) {
    const { units, echo, room, ducks, spaces, rate } = this;
    for (const layer of [echo, room]) { layer[0].fill(0); layer[1].fill(0); }
    const [left, right] = this.traceLow.run(input);
    const step = 1 / 40, away = 1 / (Math.max(0.12 * rate, Math.min(0.5 * perBeat, 0.3 * rate)) + 40);
    let change = BLOCK;
    if (T.clear !== false) for (const at of this.chords) { const i = at + late - 40; if (i >= 0 && i < BLOCK) change = i; }
    const from = this.space;
    if (change < BLOCK) {
      this.space = 1 - this.space;
      while (spaces[this.space].stale) this._empty(this.space);
      Object.assign(spaces[this.space], { idle: false, fade: 1, open: 0 });
    }
    spaces.forEach((s, side) => {
      if (s.idle) {
        if (s.stale) this._empty(side);
        return;
      }
      const on = side === this.space, steady = on && change === BLOCK, [feedL, feedR] = s.feed;
      if (steady && s.open === 1) { feedL.set(left); feedR.set(right); }
      else for (let i = 0; i < BLOCK; i++) {
        const goal = (i < change ? side === from : on) ? 1 : 0;
        s.open += Math.max(-step, Math.min(step, goal - s.open));
        feedL[i] = left[i] * s.open;
        feedR[i] = right[i] * s.open;
      }
      const e = T.echo ? units[side ? 'echo1' : 'echo0'].run(s.feed) : null;
      if (e && T.room) {
        const share = T.room.fromEcho ?? 0.5, [l, r] = e;
        for (let i = 0; i < BLOCK; i++) { feedL[i] += l[i] * share; feedR[i] += r[i] * share; }
      }
      const r = T.room ? units[side ? 'room1' : 'room0'].run(s.feed) : null;
      const level = this.levels;
      if (steady && s.fade === 1) level.set(ducks);
      else for (let i = 0; i < BLOCK; i++) {
        if (!(i < change ? side === from : on)) s.fade = Math.max(0, s.fade - away);
        level[i] = (1 - ease(1 - s.fade)) * ducks[i];
      }
      if (e) this._add(echo, e, level);
      if (r) this._add(room, r, level);
      // Every Buğu on the same song gets here in the same block. They do not all empty their memory in it.
      if (!on && !s.fade) { s.idle = true; s.stale = 2 + 2 * (this.number % 12); }
    });
  }

  /** One engine at a time, while nobody listens. */
  _empty(side) {
    const { stale } = this.spaces[side];
    if (stale <= 2) this.units[stale === 2 ? `echo${side}` : `room${side}`]?.clear();
    this.spaces[side].stale--;
  }

  _add([toL, toR], [l, r], level) {
    for (let i = 0; i < BLOCK; i++) { toL[i] += l[i] * level[i]; toR[i] += r[i] * level[i]; }
  }
}
