/**
 * Buğu: puts a melody behind a misted window. One of twelve sounds, at a distance.
 *
 * The sound that arrives is coloured, moved and given a trace by a Chain of DAWG's own engines (../bugu/chain.js).
 * What cannot be done on the way through comes as messages from the page (BuguEffect.js): where notes, chords and
 * phrases begin, the breath in front of each phrase, the air of the place and the levels.
 *
 * Latency: latencyOf(sampleRate), the same for every sound. EffectFactory.getLatencySamples repeats the maths.
 *
 * Messages in
 *   sound    { sound: { key, recipe }, levels, score }   take on a sound; the old one leaves in 20 ms and its trace rings out
 *   levels   { levels: { input, side, gains } }          gains: near, far, echo, room, breath, air; side: how much width stays
 *   score    { score: { strokes, chords, breaths: [{ beat, id }], wiped: [[from, to]] } }   beats of the song, in order
 *   clock    { clock: { beats, time, bpm, start, end } | null }   as followInsert gives it
 *   tempo    { tempo: { base, beats, tempos, seconds } | null }   the map of the song where it moves its tempo, see tempoMap.js
 *   swell    { sound, id, swell } | { sound, forget: [id] }        air { id, data }
 *   before   { on }     the sound as it came in, for listening only
 *   listenInput, watch, bypass, reset
 *   remove             taken out for good: without this it would go on for ever, heard by nobody
 * Messages out: { type: 'insertInput' .. } of ../result/tap.js, { type: 'state', key, beat, input } while watched.
 */
import { BLOCK } from '../bugu/engines.js';
import { Chain, Wait, db, ease, latencyOf } from '../bugu/chain.js';
import { inhale } from '../bugu/swell.js';
import { InputTap } from '../result/tap.js';

const SILENCE = 1e-6;
const pair = () => [new Float32Array(BLOCK), new Float32Array(BLOCK)];
const NONE = { strokes: [], chords: [], breaths: [], wiped: [] };
const SILENT = { strokes: [], chords: [] };
const LEVELS = { input: 1, side: 1, gains: [0.3, 1, 0.5, 0.5, 0.8, 1] };

/** Index of the first value that is not below `x`. */
function firstFrom(list, x) {
  let low = 0, high = list.length;
  while (low < high) { const mid = (low + high) >> 1; if ((list[mid].beat ?? list[mid]) < x) low = mid + 1; else high = mid; }
  return low;
}

/** Index of the last value that is not above `x`, or -1. */
function lastUpTo(list, x) {
  let low = 0, high = list.length;
  while (low < high) { const mid = (low + high) >> 1; if (list[mid] <= x) low = mid + 1; else high = mid; }
  return low - 1;
}

class Slot {
  constructor(rate) {
    this.chain = new Chain(rate);
    this.on = false; // heard, or ringing out
    this.level = 0;
    this.ring = 0; // what is left of the trace once the sound has gone
    this.voices = [];
    this.gains = new Float32Array(6);
  }
}

class BuguProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'wet', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' }];
  }

  constructor(options) {
    super();
    const given = options?.processorOptions?.bugu || {};
    this.latency = latencyOf(sampleRate);
    this.dry = new Wait(this.latency);
    this.slots = [new Slot(sampleRate), new Slot(sampleRate)];
    this.input = pair();
    this.mix = pair();
    this.events = { strokes: [], chords: [] };
    this.levels = LEVELS;
    this.score = NONE;
    this.bpm = 120;
    this.beat = 0; // of the next frame, also while the song stands
    this.gain = 0;
    this.mask = this.presence = 0;
    this.quiet = 1e9;
    this.blank = 0; // frames of true zeros at the input
    this.fast = this.slow = 0;
    this.refractory = 0;
    this.shot = 0;
    this.powerX = this.powerU = 0;
    this.swells = new Map(); // sound key -> id -> swell
    this.airs = new Map();
    this.port.onmessage = ({ data }) => this.receive(data);
    for (const [id, data] of Object.entries(given.airs || {})) this.airs.set(id, data);
    this.tempo = given.tempo || null;
    this.coming = given.clock?.later || [];
    if (given.clock) this.setClock(given.clock);
    if (given.levels) this.levels = given.levels;
    if (given.score) this.setScore(given.score);
    for (const [id, swell] of given.swells || []) this.keep(given.sound.key, id, swell);
    if (given.sound) this.wanted = { ...given.sound, levels: this.levels };
    // An export starts with its first frame, there is no time to get ready. Live the thread must not be held up.
    if (given.sound && given.ready) while (this.wanted || this.building) this.change();
    if (this.slots[0].on) this.slots[0].level = 1;
    this.gain = this.levels.input;
  }

  receive(data) {
    const { type } = data;
    if (type === 'sound') {
      this.wanted = { ...data.sound, levels: data.levels || this.levels };
      if (data.score) this.setScore(data.score);
    } else if (type === 'levels') {
      // They belong to the sound that was chosen last, also while it is still on its way
      const newest = this.wanted || this.building?.sound;
      if (newest) newest.levels = data.levels;
      else this.levels = data.levels;
    }
    else if (type === 'score') this.setScore(data.score);
    else if (type === 'clock') { this.coming = []; this.setClock(data.clock); }
    else if (type === 'tempo') this.setTempo(data.tempo);
    else if (type === 'swell') {
      const own = this.swells.get(data.sound);
      if (own && data.forget) {
        for (const id of data.forget) own.delete(id);
        own.longest = 0;
        for (const swell of own.values()) own.longest = Math.max(own.longest, swell.data[0].length);
      }
      if (data.swell) this.keep(data.sound, data.id, data.swell);
    } else if (type === 'air') { this.airs.clear(); this.airs.set(data.id, data.data); }
    else if (type === 'before') this.before = Boolean(data.on);
    else if (type === 'watch') this.watched = Boolean(data.on);
    else if (type === 'bypass') this.bypassed = Boolean(data.data?.bypassed ?? data.value);
    else if (type === 'reset' || type === 'flush') this.hush = 1;
    else if (type === 'remove') this.removed = true;
    else if (type === 'listenInput') {
      if (data.on) this.tap ||= new InputTap(this.port);
      else if (this.tap) { this.tap.flush(); this.tap = null; if (data.drain) this.port.postMessage({ type: 'insertEnd' }); }
    }
  }

  keep(key, id, swell) {
    let own = this.swells.get(key);
    if (!own) {
      // The sound that is heard and the one that is coming; older ones are made again when they are wanted
      const playing = this.slots.find((s) => s.on && !s.leaving)?.sound.key;
      for (const old of this.swells.keys()) if (this.swells.size > 2 && old !== playing) this.swells.delete(old);
      this.swells.set(key, own = new Map());
    }
    own.set(id, swell);
    own.longest = Math.max(own.longest || 0, swell.data[0].length);
  }

  setScore(score) {
    this.score = { ...NONE, ...score };
    // What was announced and is no longer there must not be heard
    for (const slot of this.slots) for (const v of slot.voices) if (v.id && !this.score.breaths.some((b) => b.id === v.id)) v.leave = true;
  }

  // ---- the song

  setClock(clock) {
    const now = currentFrame, old = this.clock;
    if (!clock) {
      if (old) { this.beat = this.beatAt(now); this.clock = null; this.leaveBreaths(); }
      return;
    }
    const next = { ...clock, frame: clock.time * sampleRate, perBeat: (sampleRate * 60) / clock.bpm };
    const expected = old && this.beatAt(now);
    this.clock = next;
    if (clock.bpm !== this.bpm) { this.bpm = clock.bpm; for (const slot of this.slots) if (slot.on) slot.chain.tempo(clock.bpm); }
    // The loop comes round as announced: nothing has moved. The old anchor stays, so nothing is rounded twice either.
    if (old && Math.abs(expected - this.beatAt(now)) * next.perBeat < sampleRate * 0.002) {
      const same = (this.tempo || old.perBeat === next.perBeat) && old.start === next.start && old.end === next.end;
      Object.assign(next, same ? { frame: old.frame, beats: old.beats } : { frame: now, beats: expected });
      if (this.tempo) next.time = next.frame / sampleRate; // of the beat the clock now counts from
      if (clock.moves) for (const slot of this.slots) if (slot.on) slot.chain.place(clock.beats, clock.time);
      return;
    }
    this.leaveBreaths();
    this.fresh = true;
    for (const slot of this.slots) if (slot.on) slot.chain.sync(next.beats, clock.time, this.secondsAt(next.beats));
  }

  /** Another map of the tempo: the song goes on from the beat it is at. */
  setTempo(tempo) {
    if (this.clock) this.clock = { ...this.clock, beats: this.beatAt(currentFrame), frame: currentFrame, time: currentFrame / sampleRate };
    this.tempo = tempo;
    this.leaveBreaths();
    this.fresh = true;
  }

  /** Seconds of the song up to a beat, where it moves the tempo; and the beat after so many of them. */
  secondsTo(beat) {
    const { base, beats, tempos, seconds } = this.tempo, i = lastUpTo(beats, beat);
    return i < 0 ? (beat * 60) / base : seconds[i] + ((beat - beats[i]) * 60) / tempos[i];
  }
  beatAfter(time) {
    const { base, beats, tempos, seconds } = this.tempo, i = lastUpTo(seconds, time);
    return i < 0 ? (time * base) / 60 : beats[i] + ((time - seconds[i]) * tempos[i]) / 60;
  }

  /** Seconds from the beginning of the song to a beat, at whatever tempo it is played. */
  secondsAt(beat) { return this.tempo ? this.secondsTo(beat) : (beat * 60) / this.bpm; }

  /** The way of the song from the clock on, in seconds: where it begins, how long until its loop ends, the loop's begin and length. */
  way() {
    const { beats, start, end } = this.clock, from = this.secondsTo(beats), back = this.secondsTo(start || 0), loops = end != null && end > start;
    return { from, back, until: loops ? this.secondsTo(end) - from : Infinity, round: loops ? this.secondsTo(end) - back : Infinity };
  }

  beatAt(frame) {
    const { clock: c } = this;
    if (!c) return this.beat + ((frame - currentFrame) * this.bpm) / 60 / sampleRate;
    if (this.tempo) {
      const { from, back, until, round } = this.way(), passed = (frame - c.frame) / sampleRate;
      return this.beatAfter(passed < until ? from + passed : back + ((passed - until) % round));
    }
    const beat = c.beats + (frame - c.frame) / c.perBeat;
    return c.end != null && beat >= c.end ? c.start + ((beat - c.end) % (c.end - c.start)) : beat;
  }

  /** Calls back with every entry of `list` that falls on the frames from..to, loop included: (entry, frame). */
  each(list, from, to, visit) {
    const c = this.clock;
    if (!c || !list.length) return;
    if (this.tempo) { this.eachMoved(list, from, to, visit); return; }
    const frame = Math.max(from, Math.ceil(c.frame - 0.5)), loop = c.end != null ? c.end - c.start : 0;
    const first = c.beats + (frame - 1 - c.frame) / c.perBeat, last = c.beats + (to - c.frame) / c.perBeat;
    // Beats since the anchor go on without end; every turn of the loop lays the list down once more
    for (let turn = loop && first >= c.end ? 1 + Math.floor((first - c.end) / loop) : 0; turn < 1e6; turn++) {
      const shift = turn ? c.end - c.start + (turn - 1) * loop : 0;
      if (turn && c.start + shift > last) return;
      for (let i = firstFrom(list, Math.max(first - shift, turn ? c.start : -Infinity) - 1e-9); i < list.length; i++) {
        const beat = list[i].beat ?? list[i];
        if (loop && beat >= c.end - 1e-9) break;
        const at = Math.round(c.frame + (beat + shift - c.beats) * c.perBeat);
        if (at >= to) return;
        if (at >= frame) visit(list[i], at);
      }
      if (!loop) return;
    }
  }

  /** The same where the song moves the tempo, also for what is still to come. */
  eachMoved(list, from, to, visit) {
    const c = this.clock, { from: zero, back, until, round } = this.way(), frame = Math.max(from, Math.ceil(c.frame - 0.5)), first = (frame - 1 - c.frame) / sampleRate, last = (to - c.frame) / sampleRate;
    for (let turn = first < until ? 0 : 1 + Math.floor((first - until) / round); ; turn++) {
      const begin = turn ? until + (turn - 1) * round : 0, shift = begin - (turn ? back : zero);
      if (begin > last) return;
      for (let i = firstFrom(list, Math.max(this.beatAfter(first - shift), turn ? c.start : -Infinity) - 1e-9); i < list.length; i++) {
        const beat = list[i].beat ?? list[i];
        if (until < Infinity && beat >= c.end - 1e-9) break;
        const at = Math.round(c.frame + (this.secondsTo(beat) + shift) * sampleRate);
        if (at >= to) return;
        if (at >= frame) visit(list[i], at);
      }
      if (until === Infinity) return;
    }
  }

  /** What begins within this block: from the notes while the song plays, else from the sound itself. */
  gather(frame, loud) {
    const { events, score, clock } = this;
    events.strokes.length = events.chords.length = 0;
    if (clock && score.strokes.length) {
      this.each(score.strokes, frame, frame + BLOCK, (beat, at) => {
        let gap = 0;
        this.each(score.strokes, at + 1, at + 6 * sampleRate, (_, next) => { gap ||= next - at; });
        events.strokes.push({ at: at - frame, gap, seed: Math.round(beat * 96) });
      });
      this.each(score.chords, frame, frame + BLOCK, (_, at) => events.chords.push(at - frame));
      return;
    }
    // A key is struck: the level jumps well above what it was
    let peak = 0, at = 0;
    if (!this.blank) for (let i = 0; i < BLOCK; i++) { const x = Math.abs(this.input[0][i]) + Math.abs(this.input[1][i]); if (x > peak) { peak = x; at = i; } }
    const struck = loud && peak > 0.01 && peak > 1.6 * this.slow && this.refractory <= 0;
    this.slow = Math.max(peak * 0.9, this.slow * Math.exp(-BLOCK / (0.12 * sampleRate)));
    this.refractory -= BLOCK;
    if (struck) { events.strokes.push({ at, gap: 0, seed: ++this.shot }); this.refractory = 0.07 * sampleRate; }
  }

  // ---- changing the sound

  /** One small step per block towards the sound that is wanted. */
  change() {
    const { wanted } = this;
    if (wanted && !this.building) {
      const playing = this.slots.find((s) => s.on && !s.leaving);
      // Moved values of the same sound glide
      if (playing && playing.sound.family === wanted.family && playing.chain.adjust(wanted.recipe, this.bpm)) {
        playing.sound = wanted;
        this.levels = wanted.levels;
        this.wanted = null;
        return;
      }
      const slot = this.slots.find((s) => !s.on);
      if (!slot) { for (const s of this.slots) if (s.leaving) s.hurry = true; return; }
      this.building = { slot, sound: wanted, steps: slot.chain.prepare(wanted.recipe, this.bpm) };
      this.wanted = null;
    }
    const job = this.building;
    if (!job) return;
    if (job.steps) {
      if (!job.steps.next().done) return;
      job.steps = null;
      // Already something else: do not bring this one in. The same sound with a dial moved meanwhile glides there afterwards
      if (this.wanted && this.wanted.key !== job.sound.key) { this.building = null; return; }
      this.enter(job);
      return;
    }
    this.catchUp(job);
  }

  enter(job) {
    const { slot, sound } = job, { slow } = sound.recipe.motion;
    slot.sound = sound;
    const c = this.clock, now = currentFrame, beat = this.beatAt(now);
    if (!slow || !this.past) { const from = c ? c.beats : beat; slot.chain.sync(from, c ? c.time : currentTime, this.secondsAt(from)); this.begin(slot); return; }
    // Half speed plays what came since the start of its turn. It is remembered, so it does not begin with a hole.
    const perBeat = (sampleRate * 60) / this.bpm, frames = Math.min(this.past.size - 4 * BLOCK, Math.floor(((beat - Math.floor(beat / slow.cycle) * slow.cycle) * perBeat) / BLOCK) * BLOCK, this.past.filled);
    job.left = frames;
    slot.chain.sync(beat - frames / perBeat, currentTime, this.secondsAt(beat - frames / perBeat));
  }

  catchUp(job) {
    const { slot } = job, { past } = this;
    job.left += BLOCK; // the block that has passed meanwhile
    for (let i = 0; i < 12 && job.left > 0; i++, job.left -= BLOCK) {
      const from = past.at - job.left;
      for (let ch = 0; ch < 2; ch++) for (let k = 0; k < BLOCK; k++) this.mix[ch][k] = past.ring[ch][(from + k) & past.mask];
      slot.chain.units.slow.run(this.mix);
    }
    if (job.left <= 0) this.begin(slot);
  }

  begin(slot) {
    // The new one is heard after its latency: until then the old one stays
    for (const s of this.slots) if (s.on && s !== slot) { s.leaving = true; s.wait = this.latency; for (const v of s.voices) v.leave = true; }
    slot.chain.open = this.quiet * BLOCK > this.latency ? 1 : 0;
    Object.assign(slot, { on: true, leaving: false, hurry: false, level: 0, ring: 1 });
    slot.voices.length = 0;
    this.levels = slot.sound.levels;
    slot.gains.set(this.levels.gains);
    slot.side = this.levels.side ?? 1;
    this.building = null;
    this.fresh = true;
  }

  // ---- the breath

  leaveBreaths() { for (const slot of this.slots) for (const v of slot.voices) v.leave = true; }

  startBreaths(slot, frame) {
    const own = this.swells.get(slot.sound.key), { breaths } = this.score;
    if (!own?.size || !breaths.length || !this.clock) return;
    const wish = slot.sound.recipe.breath.level ?? -5, breath = slot.gains[4], under = Math.sqrt(this.powerU), mixed = Math.sqrt(this.powerX);
    const begin = ({ id }, at) => {
      const swell = own.get(id), end = at + this.latency; // the note leaves this effect then
      if (!swell || end - frame < 0.06 * sampleRate || slot.voices.some((v) => v.end === end && !v.leave)) return;
      // Over a sound that goes on it is a little louder, but never as loud as the note
      const plain = swell.note * db(wish), most = swell.note * db(-1.5), lift = Math.max(1, Math.min(most, under * db(wish + 9)) / Math.max(1e-6, plain));
      // It should carry in its last 150 ms: first by itself, and if that is not enough the rest steps back
      const ratio = (swell.tail * lift * breath) / Math.max(1e-6, mixed) / (wish < -9 ? 0.6 : 1.05), push = ratio < 1 ? Math.min(1.7, 1 / ratio) : 1;
      const start = end - swell.data[0].length;
      slot.voices.push({ id, swell, end, level: start < frame ? 0 : 1, gain: lift * push, floor: ratio < 1 ? Math.max(this.score.dense ? 0.14 : 0.34, ratio * push) : 1 });
    };
    // After a jump the breaths that should already be under way come in the middle. Where the tempo moves, each has its own length
    this.each(breaths, frame, frame + Math.max(0, own.longest - this.latency) + BLOCK, (breath, at) => {
      const early = at - frame - Math.max(0, (own.get(breath.id)?.data[0].length ?? 0) - this.latency);
      if (early < BLOCK && (early >= 0 || this.fresh)) begin(breath, at);
    });
  }

  // ---- sound

  process([input], [output], parameters) {
    const frame = currentFrame, inL = input?.[0], inR = input?.[1] || inL, { mix } = this;
    const [outL, outR] = output;
    if (this.removed) return false; // the browser may forget this processor
    while (this.coming.length && this.coming[0].time * sampleRate <= frame + 0.5) this.setClock({ ...this.clock, moves: true, ...this.coming.shift() });
    if (this.bypassed) {
      if (inL) { outL.set(inL); outR?.set(inR); }
      return true;
    }
    this.tap?.push(inL ? [inL, inR] : this.silence ||= pair(), null, frame);

    let loud = false, blank = true;
    const goal = this.levels.input, slew = 1 - Math.exp(-1 / (0.02 * sampleRate));
    this.gain += (goal - this.gain) * (this.quiet > 64 ? 1 : 0);
    const raw = this.dryIn ||= pair(), [rawL, rawR] = raw, [intoL, intoR] = this.input;
    if (inL) {
      let { gain } = this;
      for (let i = 0; i < BLOCK; i++) {
        let l = inL[i], r = inR[i];
        if (!Number.isFinite(l + r)) l = r = 0;
        if (l !== 0 || r !== 0) blank = false;
        if (!loud && (l > SILENCE || l < -SILENCE || r > SILENCE || r < -SILENCE)) loud = true;
        rawL[i] = l;
        rawR[i] = r;
        gain += (goal - gain) * slew;
        intoL[i] = l * gain;
        intoR[i] = r * gain;
      }
      this.gain = gain;
    } else {
      for (const channel of [rawL, rawR, intoL, intoR]) channel.fill(0);
      this.gain += (goal - this.gain) * (1 - (1 - slew) ** BLOCK);
    }
    this.blank = blank ? this.blank + BLOCK : 0;
    // Nothing plays, and nothing is left of what did: then only the time goes on
    const asleep = !loud && (this.quiet + 1) * BLOCK > 10 * sampleRate && this.rest, empty = asleep && this.blank > this.dry.size;
    const dry = empty ? raw : this.dry.run(raw, this.latency);
    this.remember(loud);
    this.quiet = loud ? 0 : this.quiet + 1;
    this.gather(frame, loud);
    if (this.wanted || this.building) this.change();
    for (const slot of this.slots) if (slot.on && !slot.leaving) this.startBreaths(slot, frame);
    this.fresh = false;

    const c = this.clock, perBeat = (sampleRate * 60) / this.bpm, beat = this.beatAt(frame);
    mix[0].fill(0);
    mix[1].fill(0);
    let heard = false;
    for (const slot of this.slots) {
      if (!slot.on) continue;
      if (asleep && !slot.voices.length) { if (slot.leaving) slot.on = false; continue; }
      this.layers(slot, frame, beat, perBeat);
      heard = true;
    }
    if (heard && this.hush) {
      // Stop: everything that still sounds is gone in 10 ms
      const fall = 1 / (0.01 * sampleRate);
      for (let i = 0; i < BLOCK; i++) { this.hush = Math.max(0, this.hush - fall); mix[0][i] *= this.hush; mix[1][i] *= this.hush; }
      if (!this.hush) this.restart();
    }
    if (!heard) this.hush = 0;

    // A wiped bar is the sound as it came. The change is over exactly when the first note of the bar is heard.
    const wet = Math.min(1, Math.max(0, parameters.wet[0])), wiped = this.score.wiped, step = 1 / this.latency;
    const ready = this.slots.some((s) => s.on && !s.leaving) ? 1 : 0;
    this.wetNow ??= wet;
    let top = 0;
    const [mixL, mixR] = mix, [dryL, dryR] = dry, still = empty && !heard;
    if (still) { outL.fill(0); outR?.fill(0); }
    for (let from = 0; from < BLOCK; from += 16) {
      const clear = !ready || this.before || (c && wiped.length && this.wipedAt(this.beatAt(frame + from))) ? 1 : 0;
      let { mask, wetNow } = this;
      if (still && mask === clear && wetNow === wet) continue;
      for (let i = from; i < from + 16; i++) {
        mask += Math.max(-step, Math.min(step, clear - mask));
        wetNow += (wet - wetNow) * slew;
        const m = mask * mask * (3 - 2 * mask), w = wetNow * (1 - m);
        const l = mixL[i] * w + dryL[i] * (1 - w), r = mixR[i] * w + dryR[i] * (1 - w);
        outL[i] = l;
        if (outR) outR[i] = r;
        const a = Math.abs(l) + Math.abs(r);
        if (a > top) top = a;
      }
      this.mask = mask;
      this.wetNow = wetNow;
    }
    if (!Number.isFinite(top)) { outL.fill(0); outR?.fill(0); this.restart(); top = 0; }
    this.rest = top < 4 * SILENCE;
    this.beat = this.beatAt(frame + BLOCK);
    if (this.watched && (frame / BLOCK) % 12 === 0) {
      this.port.postMessage({ type: 'state', key: this.slots.find((s) => s.on && !s.leaving)?.sound.key ?? null, beat: c ? beat : null, input: loud });
    }
    return true;
  }

  /** Everything half speed needs when it is chosen in the middle of its turn. */
  remember(loud) {
    const past = this.past ||= Object.assign(new Wait(8.5 * sampleRate), { filled: 0 });
    past.filled = Math.min(past.size, past.filled + BLOCK);
    if (loud || !past.empty) past.write(this.input);
    else past.at = (past.at + BLOCK) & past.mask;
    if (loud) { past.empty = false; past.zeros = 0; } else if (!past.empty && (past.zeros = (past.zeros || 0) + BLOCK) > past.size) past.empty = true;
  }

  wipedAt(beat) {
    const { wiped } = this.score;
    let low = 0, high = wiped.length;
    while (low < high) { const mid = (low + high) >> 1; if (wiped[mid][1] <= beat + 1e-6) low = mid + 1; else high = mid; }
    return low < wiped.length && wiped[low][0] <= beat + 1e-6;
  }

  layers(slot, frame, beat, perBeat) {
    const { mix } = this, { chain, gains, voices, sound } = slot, target = this.levels.gains;
    let source = this.input;
    const gone = slot.leaving && !slot.level; // only the trace is left
    if (gone) source = this.silence ||= pair();
    else if (slot.leaving) {
      // It hears the input fade, so that nothing breaks off inside its echo
      source = this.fading ||= pair();
      const fall = 1 / (0.02 * sampleRate);
      for (let i = 0; i < BLOCK; i++) { const g = ease(Math.max(0, slot.level - Math.max(0, i - slot.wait) * fall)); source[0][i] = this.input[0][i] * g; source[1][i] = this.input[1][i] * g; }
    }
    chain.run(source, slot.leaving ? SILENT : this.events, beat, perBeat, gone);
    const { near, far, echo, room, ducks } = chain, slew = 1 - Math.exp(-1 / (0.012 * sampleRate)), rise = 1 / (0.02 * sampleRate);
    const linger = Math.exp(-1 / ((slot.hurry ? 0.004 : 0.5) * sampleRate)), air = slot.leaving ? null : this.airs.get(sound.id), wait = 1 - Math.exp(-1 / (0.8 * sampleRate));
    const busy = voices.length > 0, outL = mix[0], outR = mix[1], [nearL, nearR] = near, [farL, farR] = far, [echoL, echoR] = echo, [roomL, roomR] = room;
    const out = 1 / (0.01 * sampleRate), back = 1 / (0.03 * sampleRate);
    const present = this.quiet * BLOCK < 4 * sampleRate ? 1 : 0, follow = 1 - Math.exp(-1 / (0.06 * sampleRate));
    let along = beat * perBeat; // where in the air the song is
    if (this.tempo) { // the frames that have passed. It goes on evenly, also where the clock is set right by a few of them
      along = this.secondsTo(beat) * sampleRate;
      if (Math.abs(along - slot.along) < 0.01 * sampleRate) ({ along } = slot);
      slot.along = along + BLOCK;
    }
    let place = air ? Math.round(along) % air[0].length : 0;
    if (place < 0) place += air[0].length;
    const { leaving } = slot, wide = this.levels.side ?? 1, scale = air ? air.scale || 1 : 1, airL = air?.[0], airR = air?.[1];
    let { powerX, powerU, presence } = this, still = !leaving && slot.level === 1 && slot.side + (wide - slot.side) * slew === slot.side;
    for (let k = 0; k < 6 && still; k++) still = Math.fround(gains[k] + (target[k] - gains[k]) * slew) === gains[k];
    for (let i = 0; i < BLOCK; i++) {
      if (leaving) {
        if (slot.wait > 0) slot.wait--;
        else { slot.level = Math.max(0, slot.level - rise); slot.ring *= linger; }
      } else if (!still) {
        slot.level = Math.min(1, slot.level + rise);
        for (let k = 0; k < 6; k++) gains[k] += (target[k] - gains[k]) * slew;
        slot.side += (wide - slot.side) * slew;
      }
      let inside = 1, under = 1, bl = 0, br = 0;
      if (busy) for (const v of voices) {
        const d = v.end - (frame + i), n = v.swell.data[0].length;
        if (d < 1 || d > n) continue;
        v.level = v.leave ? Math.max(0, v.level - out) : Math.min(1, v.level + back);
        const open = 1 - (1 - inhale(d, n)) * v.level, g = v.gain * v.level;
        inside *= open;
        under *= 1 - (1 - v.floor) * Math.min(1, (1 - open) / 0.5);
        bl += v.swell.data[0][n - d] * g;
        br += v.swell.data[1][n - d] * g;
      }
      const level = ease(slot.level), trace = (leaving ? slot.ring * (0.7 + 0.3 * level) : level) * inside * under, n = gains[0] * level * under, f = gains[1] * level * under;
      const e = gains[2] * trace, r = gains[3] * trace, b = gains[4];
      const left = nearL[i] * n + farL[i] * f + echoL[i] * e + roomL[i] * r, right = nearR[i] * n + farR[i] * f + echoR[i] * e + roomR[i] * r;
      const middle = (left + right) / 2, apart = ((left - right) / 2) * slot.side, l = middle + apart, q = middle - apart;
      if (!leaving) {
        powerX += (l * l + q * q - powerX) * follow;
        const ul = 0.75 * farL[i] + 0.35 * nearL[i], ur = 0.75 * farR[i] + 0.35 * nearR[i];
        powerU += (ul * ul + ur * ur - powerU) * follow;
      }
      let al = 0, ar = 0;
      if (air) {
        presence += (present - presence) * wait;
        const g = gains[5] * level * presence * inside * (0.5 + 0.5 * ducks[i]) * scale;
        al = airL[place] * g;
        ar = airR[place] * g;
        if (++place === airL.length) place = 0;
      }
      outL[i] += l + bl * b + al;
      outR[i] += q + br * b + ar;
    }
    Object.assign(this, { powerX, powerU, presence });
    for (let i = voices.length; i--;) if (voices[i].end - frame <= BLOCK || (voices[i].leave && !voices[i].level)) voices.splice(i, 1);
    if (slot.leaving && !slot.level && slot.ring < 0.002) slot.on = false;
  }

  /** From silence, with the sound that is on. */
  restart() {
    const playing = this.slots.find((s) => s.on && !s.leaving) || null;
    for (const s of this.slots) { s.on = false; s.voices.length = 0; }
    this.hush = 0;
    if (playing) this.wanted ||= { ...playing.sound, levels: this.levels };
  }
}

registerProcessor('bugu-processor', BuguProcessor);
