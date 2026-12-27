/**
 * The hits of a sound, harder or softer, and where their tails end.
 *
 * The sound is heard in three bands. In each a hit is a top that stands out from the loudest moment just before it, so
 * noise, chords and bass that stand are none, whatever their level. Each band is pushed, closed and opened by its own hits: a
 * hi-hat does not bring back the kick that was closed before it. Both sides always get the same gain.
 *
 * The bands are split by short running means and the rest is what is left over: together they are the sound itself, only later.
 * That delay also lets a gain be there before its hit is.
 *
 * The numbers were set on drums, loops, bass, chords and noise at equal loudness inside three songs, and checked on others.
 */
const { abs, exp, log10, max, min, round, sign } = Math;

const LATENCY = 0.0036; // seconds
/** Samples. EffectFactory.getLatencySamples repeats this. */
export const latencyOf = (rate) => round(LATENCY * rate);

export const SPLIT = [200, 3300]; // Hz
const SILENT = -200;
const FLOOR = -90; // dBFS: nothing below it is a hit or is lifted
const QUIET = 60; // dB below the loudest of the last seconds: neither
const RISE = 0.003; // seconds a hit may take to get there
const FROM = 3, FULL = 5; // dB it stands out by: a little, and entirely
const AGAIN = 0.02; // seconds until the next one
const PUSH = 3; // hops until a push is there
const AHEAD = 4; // hops a push has to bend around a top
const WHOLE = 0.2; // share of the time of a tail in which it stays as it is
const CLOSED = -60, ENDED = -30; // dB: a tail that is gone, and what is taken away where it ends
const MOST = 24; // dB a tail is lifted
/**
 * Per band. past: seconds a hit has to stand out from, more than one cycle of the lowest bass; held: seconds the top of a cycle counts as the level; stays: seconds a hit is pushed when it does not fall by itself;
 * returns: seconds a softened hit takes to come back, so that it does not hit a second time
 */
export const BANDS = [
  { past: 0.035, held: 0.013, stays: 0.006, returns: 0.02 },
  { past: 0.035, held: 0.005, stays: 0.018, returns: 0.05 },
  { past: 0.025, held: 0.003, stays: 0.016, returns: 0.03 },
];

const KNOBS = ['attack', 'ring', 'output', 'mix'], SOUND_KNOBS = ['attack', 'ring'];
const NEW = 0.045; // seconds after a note in which its hit is heard: a recording may begin with a breath of silence
const EARLY = 0.006; // seconds a hit may come before its note says so
const VOICES = 24;
const LEAVE = 1200; // dB per second a note fades with that was cut off
const UNKNOWN = 1.5; // seconds a note counts whose recording nobody has heard

const toDb = (v) => (v > 1e-10 ? 20 * log10(v) : SILENT);
const factor = (db) => 10 ** (db / 20);

/** Three running means in a row: a smooth low-pass that delays every tone by the same time */
class Mean {
  constructor(length) {
    this.length = length;
    this.lines = [0, 1, 2].map(() => new Float64Array(length));
    this.sums = new Float64Array(3);
    this.at = 0;
  }

  next(x) {
    const { length, lines, sums, at } = this;
    for (let k = 0; k < 3; k++) {
      sums[k] += x - lines[k][at];
      lines[k][at] = x;
      x = sums[k] / length;
    }
    this.at = at + 1 === length ? 0 : at + 1;
    return x;
  }
}

class Delay {
  constructor(samples) { this.line = new Float64Array(samples + 1); this.at = 0; }

  next(x) {
    this.line[this.at] = x;
    this.at = this.at + 1 === this.line.length ? 0 : this.at + 1;
    return this.line[this.at];
  }
}

/** What one band hears: levels in dB, times in hops. */
class Band {
  constructor({ past, held }, hops) {
    this.levels = new Float32Array(hops(past) + hops(RISE) + 1).fill(SILENT);
    this.recent = new Float32Array(hops(held)).fill(SILENT);
    this.raw = SILENT; // top of the last hop
    this.level = SILENT; // and of the last cycle
    this.since = 1e9; // the last hit
    this.strength = 0;
    this.slow = null; // level without its ripple
    this.least = 0; // lowest of it since the hit
    this.lowest = 0; // of it between two hits
    this.floors = []; // of the last hits
    this.floor = SILENT; // what the sound falls back to: the room
    this.swells = 0; // 0..1: it rose again without a hit
    this.fresh = 0; // 0..1: how much of a hit began with this hop
    this.gain = this.from = 1;
  }
}

/** What becomes of one hit in one band, dB. */
class Course {
  constructor() {
    this.top = SILENT;
    this.since = 1e9;
    this.strength = 0;
    this.whole = 0; // dB of the fall of its tail that are not heard yet: until then it stays as it is
    this.push = this.tail = this.lift = 0;
  }
}

/** A note of a known sound, as long as it can be heard. `at`: hop it began with, `louder`: dB against the recording its levels were read from */
class Voice {
  constructor(sound, { id, levels, ends }, at, louder) { this.sound = sound; this.id = id; this.heard = levels; this.ends = ends; this.leaves = false; this.at = at; this.louder = louder; this.courses = BANDS.map(() => new Course()); this.levels = new Float32Array(BANDS.length); }
}

const NONE = [];
const energy = (db) => (db <= FLOOR ? 0 : 10 ** (db / 10));

export class Shaper {
  constructor(rate) {
    this.hop = 16 * max(1, round(rate / 48000)); // 0.36 ms: gains are found once per hop and drawn in between
    this.second = rate / this.hop;
    const hops = (seconds) => max(1, round(seconds * this.second)), glide = (seconds) => 1 - exp(-1 / (seconds * this.second));
    this.rise = hops(RISE);
    this.ease = { knob: glide(0.02), level: glide(0.012), open: glide(0.012), lift: glide(0.01) };
    this.bands = BANDS.map((band) => new Band(band, hops));
    this.common = BANDS.map(() => new Course()); // hits nobody knows, or all of them while every sound is set alike
    this.sounds = NONE; // [{ attack, tail, ring, levels, ends }]
    this.knobs = []; // of each sound, as they stand
    this.voices = [];
    this.margin = 2;

    const delay = this.delay = latencyOf(rate), lengths = SPLIT.map((hz) => 2 * round(((0.37 * rate) / hz - 1) / 2) + 1), wait = lengths.map((n) => delay - (3 * (n - 1)) / 2);
    this.sides = [0, 1].map(() => ({
      whole: new Delay(delay), low: new Mean(lengths[0]), rest: new Mean(lengths[1]), lowWait: new Delay(wait[0]), restWait: new Delay(wait[1]),
      a: 0, b: 0, c: 0, d: 0, // four one-pole filters that hear the bands at once
    }));
    this.hears = SPLIT.map((hz) => 1 - exp((-2 * Math.PI * hz) / rate));

    this.found = new Float64Array(3); // tops of this hop, per band
    this.top = 0; // and of the whole sound
    this.tops = new Float32Array(Math.ceil((delay + 1) / this.hop) + 2); // of the hops that are still to be played
    this.loudest = SILENT;
    this.out = this.outFrom = 1;
    this.now = null; // the knobs as they stand
    this.n = this.tick = 0;
  }

  /**
   * Settings per sound, or none: then every hit follows the common ones. [{ id, attack, tail, ring, levels, ends }]
   * `strangers`: something without notes plays here too, a recording: what is louder than the notes explain is left to the common ones.
   * `follows`: this one has none of its own and goes with the common ones, also where the song moves them.
   * `levels`: how loud it is over time, see levelsOf(); `ends`: a name, sounds that share it cut each other off.
   */
  know(sounds, strangers = true) {
    this.margin = strangers ? 2 : 16; // another take of a drum is a few dB louder or softer, that is no stranger
    const knobs = new Map(this.sounds.map((sound, i) => [sound.id, this.knobs[i]]));
    this.sounds = sounds?.length ? sounds : NONE;
    this.knobs = this.sounds.map(({ id, attack = 0, ring = 0, follows }) => knobs.get(id) || (follows && this.now ? { attack: this.now.attack, ring: this.now.ring } : { attack, ring }));
    for (const voice of this.voices) { const i = this.sounds.findIndex(({ id }) => id === voice.id); if (i < 0) voice.leaves = true; else voice.sound = i; }
  }

  /** The song has stopped or jumped: what was told is no longer heard. */
  forget() { for (const voice of this.voices) voice.leaves = true; }

  /** The note of a known sound begins `after` samples from now. */
  note(sound, louder = 0, after = 0) {
    const known = this.sounds[sound];
    if (!known) return;
    if (known.ends) for (const voice of this.voices) if (voice.ends === known.ends) voice.leaves = true; // an open hi-hat that is closed
    const voice = new Voice(sound, known, this.tick + (this.n + after) / this.hop, louder);
    // Its hit has just been heard, a moment before the note was told
    this.bands.forEach((band, b) => { if (band.unknown && band.since < EARLY * this.second) { this.begin(voice.courses[b], 1, SILENT, band.since); band.unknown = false; } });
    this.voices.push(voice);
    if (this.voices.length > VOICES) this.voices.shift();
  }

  /** A hop is full: where in its hit is each band, and what gain follows? */
  think(settings) {
    const { bands, found, tick, tops, voices } = this;
    this.now ||= { ...settings };
    const { now } = this;
    this.turn(now, settings, KNOBS);
    this.sounds.forEach((sound, i) => { const to = sound.follows ? settings : sound; this.turn(this.knobs[i], to, SOUND_KNOBS); this.knobs[i].tail = to.tail; });

    // Pushed hits end at `top`. Their tops are known before they are played, so the gain bends around them and nothing is cut off.
    tops[tick % tops.length] = this.top;
    this.top = 0;
    let ahead = 0;
    for (let k = tops.length - 1 - AHEAD; k < tops.length; k++) ahead = max(ahead, tops[(tick - k + 2 * tops.length) % tops.length]);
    const room = ahead > 0 ? max(1, factor(settings.top) / ahead) : 1e3;

    this.outFrom = this.out;
    this.out = factor(now.output);
    this.loudest -= 12 / this.second;
    for (let b = 0; b < 3; b++) this.loudest = max(this.loudest, toDb(found[b]));
    if (voices.length) this.recall();
    for (let b = 0; b < 3; b++) {
      const band = bands[b];
      this.follow(band, toDb(found[b]));
      found[b] = 0;
      band.from = band.gain;
      const gain = 1 + (this.gainOf(band, b, now) - 1) * now.mix;
      band.gain = abs(gain - 1) < 1e-6 ? 1 : min(gain, room);
    }
    this.tick = tick + 1;
  }

  turn(now, to, knobs) {
    for (const key of knobs) now[key] = abs(to[key] - now[key]) < 1e-5 ? to[key] : now[key] + (to[key] - now[key]) * this.ease.knob;
  }

  /** How loud every note should be by now, and which have rung out */
  recall() {
    const { voices, tick, second } = this;
    let kept = 0;
    for (const voice of voices) {
      const { heard, levels } = voice, age = tick - voice.at, i = Math.floor(age / second / (heard?.step || 1));
      if (voice.leaves) voice.louder -= LEAVE / second;
      let loud = SILENT;
      for (let b = 0; b < 3; b++) {
        const list = heard?.bands[b];
        levels[b] = !list || i < 0 || i >= list.length ? SILENT : list[i] + voice.louder;
        loud = max(loud, levels[b]);
      }
      if (heard ? loud > this.loudest - QUIET || (age < 0.05 * second && !voice.leaves) : age < UNKNOWN * second && !voice.leaves) voices[kept++] = voice;
    }
    voices.length = kept;
  }

  /** Is this a hit, and how loud is it now? */
  follow(band, level) {
    const { tick, second, rise, ease } = this, { levels, recent } = band;
    let past = FLOOR;
    for (let k = rise; k < levels.length; k++) past = max(past, levels[(tick - k + levels.length) % levels.length]);
    levels[tick % levels.length] = level;
    recent[tick % recent.length] = level;
    band.raw = level;
    band.level = SILENT;
    for (const v of recent) band.level = max(band.level, v);
    band.since += 1;
    band.fresh = 0;

    const strength = level < max(FLOOR, this.loudest - QUIET) ? 0 : min(1, max(0, (level - past - FROM) / (FULL - FROM))), next = band.since > AGAIN * second;
    if (strength > 0 && (next || strength > band.strength)) {
      if (next) {
        band.since = 0;
        band.floors = [band.lowest, ...band.floors.slice(0, 3)];
        band.floor = min(...band.floors, 0) || SILENT;
        band.lowest = 0;
      }
      band.strength = band.fresh = strength;
      band.swells *= 1 - strength;
    }

    // A sound that swells without a hit was closed by mistake
    const heard = max(level, -120);
    band.slow = band.slow === null || band.slow < -110 ? heard : band.slow + (heard - band.slow) * ease.level;
    band.least = band.since < 0.05 * second ? band.slow : min(band.least, band.slow);
    band.swells = max(band.swells, min(1, max(0, (band.slow - band.least - 6) / 4)));
    if (band.slow > -110 || band.floors.length) band.lowest = min(band.lowest, band.slow); // silence before the first hit says nothing
    band.floor = min(band.slow, band.floor + 12 / second);
  }

  /** A hit takes its course. As far as it is one, its tail begins again: a doubtful one changes little. */
  begin(course, strength, level, since = 0) {
    if (course.since + 1 > AGAIN * this.second) { course.since = since - 1; course.top = level; } // shape() counts this hop
    course.strength = strength;
    course.tail = max(course.tail, toDb(strength) + course.whole * strength);
  }

  /** Of this band, as a factor. Where several sounds ring at once each counts by its share of what is heard. */
  gainOf(band, b, now) {
    const { knobs, voices, second, common } = this;
    if (!voices.length) {
      if (band.fresh) { band.unknown = true; this.begin(common[b], band.fresh, band.raw); }
      return this.shape(common[b], b, now, band.level, band.raw, band, band.swells);
    }
    // Whose hit is it? Of the notes that have just begun. Under another hit a note may not be heard to begin, but its recording
    // says when it does. A hit without a note is nobody's.
    let someone = false;
    for (const v of voices) {
      const age = this.tick - v.at, course = v.courses[b], { heard } = v, starts = heard ? heard.starts[b] * second : 0;
      if (age < 0 || age > NEW * second + starts) continue;
      someone = true;
      if (course.strength === 0 && knobs[v.sound]?.tail > 0) course.whole = (-ENDED * WHOLE) / (1 - WHOLE);
      if (course.strength === 0 && (heard && age >= starts || band.fresh && age >= starts - EARLY * second)) this.begin(course, 1, SILENT);
    }
    if (band.fresh) {
      band.unknown = !someone;
      if (!someone) this.begin(common[b], band.fresh, band.raw);
    }
    const all = energy(band.level);
    let told = 0, sum = 0;
    for (const v of voices) {
      const known = v.heard, level = known ? v.levels[b] : band.level, part = energy(level), g = this.shape(v.courses[b], b, knobs[v.sound] || now, level, known ? level : band.raw, band, 0);
      told += part;
      sum += part * g * g;
    }
    const rest = max(0, all - this.margin * told), g = this.shape(common[b], b, now, band.level, band.raw, band, band.swells);
    return told + rest > 0 ? Math.sqrt((sum + rest * g * g) / (told + rest)) : 1;
  }

  /** The gain of one course as a factor. */
  shape(course, b, { attack, ring, tail }, level, raw, band, swells) {
    const { second, ease } = this, { stays, returns } = BANDS[b], stay = stays * second;
    course.since += 1;
    if (course.since < AGAIN * second) course.top = max(course.top, raw);
    const late = max(0, course.since - stay), size = abs(attack) * course.strength, drop = max(0, course.top - level);

    // The hit: gone sooner when the sound itself is gone. A softened one never comes back faster than the sound falls.
    const share = attack > 0 ? max(0, size - max(0, drop - 10)) * exp(-late / (0.6 * stay)) : min(max(0, size - 0.85 * drop), max(size * exp(-late / (returns * second)), size - 3 - (30 * late) / second));
    const step = size / PUSH + 0.5, faded = attack > 0 ? course.push * exp(-1 / (0.6 * stay)) : -1e3;
    course.push += min(step, max(-step, max(faded, sign(attack) * share) - course.push));

    // The tail ends `tail` seconds after the hit, whatever its length was
    if (tail > 0) {
      const rate = ENDED / ((1 - WHOLE) * tail * second);
      course.whole = (-ENDED * WHOLE) / (1 - WHOLE);
      course.tail = swells > 0 ? course.tail + (course.whole - course.tail) * ease.open * swells : course.tail;
      course.tail = max(CLOSED, course.tail + rate * (1 - swells));
    } else { course.whole = 0; course.tail = abs(course.tail) < 1e-3 ? 0 : course.tail * (1 - ease.open); }

    // or falls more slowly by `ring`, down to the room, which stays where it is
    const wanted = ring > 0 ? min(MOST, ring * drop) * min(1, max(0, (band.slow - max(band.floor, FLOOR) - 5) / 8)) : 0;
    course.lift += (wanted - course.lift) * (course.since < 4 ? 0.5 : ease.lift);
    if (course.lift < 1e-4) course.lift = 0;
    const db = course.push + min(0, course.tail) + course.lift;
    return course.tail <= CLOSED ? 0 : db === 0 ? 1 : factor(db);
  }

  /** settings: { attack dB, tail seconds or 0, ring 0..1, mix 0..1, output dB, top dBFS } */
  process(input, output, settings) {
    const { sides, hop, bands: [low, mid, high], found, hears: [slow, fast] } = this, channels = min(input.length, output.length, 2);
    if (!this.now) this.think(settings);
    for (let i = 0; i < input[0].length; i++) {
      const t = this.n / hop, at = ({ from, gain }) => from + (gain - from) * t - 1, gLow = at(low), gMid = at(mid), gHigh = at(high), out = this.outFrom + (this.out - this.outFrom) * t;
      for (let ch = 0; ch < channels; ch++) {
        const s = sides[ch], x = Number.isFinite(input[ch][i]) ? input[ch][i] : 0;
        s.a += slow * (x - s.a);
        s.b += slow * (s.a - s.b);
        s.c += fast * (x - s.c);
        s.d += fast * (s.c - s.d);
        found[0] = max(found[0], abs(s.b));
        found[1] = max(found[1], abs(s.d - s.a));
        found[2] = max(found[2], abs(x - s.c));
        this.top = max(this.top, abs(x));

        const whole = s.whole.next(x), lows = s.lowWait.next(s.low.next(x)), rest = s.restWait.next(s.rest.next(x));
        output[ch][i] = (whole + lows * gLow + (rest - lows) * gMid + (whole - rest) * gHigh) * out;
      }
      if (++this.n === hop) { this.n = 0; this.think(settings); }
    }
  }
}
