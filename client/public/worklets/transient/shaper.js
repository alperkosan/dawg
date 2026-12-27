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

const SPLIT = [200, 3300]; // Hz
const SILENT = -200;
const FLOOR = -90; // dBFS: nothing below it is a hit or is lifted
const QUIET = 60; // dB below the loudest of the last seconds: neither
const RISE = 0.003; // seconds a hit may take to get there
const FROM = 3, FULL = 5; // dB it stands out by: a little, and entirely
const AGAIN = 0.02; // seconds until the next one
const PUSH = 3; // hops until a push is there
const AHEAD = 4; // hops a push has to bend around a top
const CLOSED = -60, ENDED = -30; // dB: a tail that is gone, and what is taken away where it ends
const MOST = 24; // dB a tail is lifted
/**
 * Per band. past: seconds a hit has to stand out from, more than one cycle of the lowest bass; held: seconds the top of a cycle counts as the level; stays: seconds a hit is pushed when it does not fall by itself;
 * returns: seconds a softened hit takes to come back, so that it does not hit a second time
 */
const BANDS = [
  { past: 0.035, held: 0.013, stays: 0.006, returns: 0.02 },
  { past: 0.035, held: 0.005, stays: 0.018, returns: 0.05 },
  { past: 0.025, held: 0.003, stays: 0.016, returns: 0.03 },
];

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

/** What is known about the hits of one band. Levels in dB, times in hops. */
class Band {
  constructor({ past, held, stays, returns }, hops, second) {
    this.levels = new Float32Array(hops(past) + hops(RISE) + 1).fill(SILENT);
    this.recent = new Float32Array(hops(held)).fill(SILENT);
    this.stays = stays * second;
    this.returns = returns * second;
    this.top = SILENT; // of the last hit
    this.since = 1e9;
    this.strength = 0;
    this.slow = null; // level without its ripple
    this.least = 0; // lowest of it since the hit
    this.lowest = 0; // of it between two hits
    this.floors = []; // of the last hits
    this.floor = SILENT; // what the sound falls back to: the room
    this.swells = 0; // 0..1: it rose again without a hit
    this.whole = 0; // dB of the fall of its tail that are not heard yet: until then it stays as it is
    this.push = this.tail = this.lift = 0;
    this.gain = this.from = 1;
  }
}

export class Shaper {
  constructor(rate) {
    this.hop = 16 * max(1, round(rate / 48000)); // 0.36 ms: gains are found once per hop and drawn in between
    this.second = rate / this.hop;
    const hops = (seconds) => max(1, round(seconds * this.second)), glide = (seconds) => 1 - exp(-1 / (seconds * this.second));
    this.rise = hops(RISE);
    this.ease = { knob: glide(0.02), level: glide(0.012), open: glide(0.012), lift: glide(0.01) };
    this.bands = BANDS.map((band) => new Band(band, hops, this.second));

    const delay = latencyOf(rate), lengths = SPLIT.map((hz) => 2 * round(((0.37 * rate) / hz - 1) / 2) + 1), wait = lengths.map((n) => delay - (3 * (n - 1)) / 2);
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

  /** A hop is full: where in its hit is each band, and what gain follows? */
  think(settings) {
    const { bands, found, tick, tops, ease } = this;
    this.now ||= { ...settings };
    const { now } = this;
    for (const key of ['attack', 'ring', 'output', 'mix']) now[key] = abs(settings[key] - now[key]) < 1e-5 ? settings[key] : now[key] + (settings[key] - now[key]) * ease.knob;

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
    for (let b = 0; b < 3; b++) {
      const band = bands[b];
      this.follow(band, toDb(found[b]));
      found[b] = 0;
      this.shape(band, now, settings.tail);
      band.from = band.gain;
      const gain = band.tail <= CLOSED ? 1 - now.mix : 1 + (factor(band.push + min(0, band.tail) + band.lift) - 1) * now.mix;
      band.gain = abs(gain - 1) < 1e-6 ? 1 : min(gain, room);
    }
    this.tick = tick + 1;
  }

  /** Is this a hit, and how far has the last one fallen? */
  follow(band, level) {
    const { tick, second, rise, ease } = this, { levels, recent } = band;
    let past = FLOOR;
    for (let k = rise; k < levels.length; k++) past = max(past, levels[(tick - k + levels.length) % levels.length]);
    levels[tick % levels.length] = level;
    recent[tick % recent.length] = level;
    band.since += 1;

    const strength = level < max(FLOOR, this.loudest - QUIET) ? 0 : min(1, max(0, (level - past - FROM) / (FULL - FROM))), next = band.since > AGAIN * second;
    if (strength > 0 && (next || strength > band.strength)) {
      if (next) {
        band.since = 0; band.top = level;
        band.floors = [band.lowest, ...band.floors.slice(0, 3)];
        band.floor = min(...band.floors, 0) || SILENT;
        band.lowest = 0;
      }
      band.strength = strength;
      // As far as it is a hit, the tail begins again: a doubtful one changes little
      band.tail = max(band.tail, toDb(strength) + band.whole * strength);
      band.swells *= 1 - strength;
    }
    if (band.since < AGAIN * second) band.top = max(band.top, level);

    // A sound that swells without a hit was closed by mistake
    const heard = max(level, -120);
    band.slow = band.slow === null || band.slow < -110 ? heard : band.slow + (heard - band.slow) * ease.level;
    band.least = band.since < 0.05 * second ? band.slow : min(band.least, band.slow);
    band.swells = max(band.swells, min(1, max(0, (band.slow - band.least - 6) / 4)));
    if (band.slow > -110 || band.floors.length) band.lowest = min(band.lowest, band.slow); // silence before the first hit says nothing
    band.floor = min(band.slow, band.floor + 12 / second);
  }

  shape(band, { attack, ring }, tail) {
    const { second, ease } = this, late = max(0, band.since - band.stays), size = abs(attack) * band.strength;
    let level = SILENT;
    for (const v of band.recent) level = max(level, v);
    const drop = max(0, band.top - level);

    // The hit: gone sooner when the sound itself is gone. A softened one never comes back faster than the sound falls.
    const share = attack > 0 ? max(0, size - max(0, drop - 10)) * exp(-late / (0.6 * band.stays)) : max(0, size - 0.85 * drop) * exp(-late / band.returns);
    const step = size / PUSH + 0.5, faded = attack > 0 ? band.push * exp(-1 / (0.6 * band.stays)) : -1e3;
    band.push += min(step, max(-step, max(faded, sign(attack) * share) - band.push));

    // The tail ends `tail` seconds after the hit, whatever its length was
    if (tail > 0) {
      const rate = ENDED / (0.8 * tail * second);
      band.whole = -rate * 0.2 * tail * second;
      band.tail = band.swells > 0 ? band.tail + (band.whole - band.tail) * ease.open * band.swells : band.tail;
      band.tail = max(CLOSED, band.tail + rate * (1 - band.swells));
    } else { band.whole = 0; band.tail = abs(band.tail) < 1e-3 ? 0 : band.tail * (1 - ease.open); }

    // or falls more slowly by `ring`, down to the room, which stays where it is
    const wanted = ring > 0 ? min(MOST, ring * drop) * min(1, max(0, (band.slow - max(band.floor, FLOOR) - 5) / 8)) : 0;
    band.lift += (wanted - band.lift) * (band.since < 4 ? 0.5 : ease.lift);
    if (band.lift < 1e-4) band.lift = 0;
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
