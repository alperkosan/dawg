import { SongClock } from '../song-clock.js';
import { finite } from '../motion.js';

const sources = { live: 0, fresh: 1, chirp: 2, ahh: 3, grain: 4, voice: 5 };
const clamp = x => Math.min(1, Math.max(0, x));
const ease = x => x * x * (3 - 2 * x);

// [beats after the note, additional milliseconds, value]. Integrate the
// smooth velocity analytically so seeking does not need a warm-up pass.
function curve(keys, song, beat, start, limit) {
  const points = [];
  for (const key of Array.isArray(keys) ? keys : []) {
    if (!Array.isArray(key) || !key.slice(0, 3).every(Number.isFinite) || key.length < 3) continue;
    const time = Math.max(0, song.secondsTo(beat + key[0]) - start + key[1] / 1000);
    const value = limit === 1 ? clamp(key[2]) : Math.max(-limit, Math.min(limit, key[2]));
    points.push({ time, value, area: 0 });
  }
  points.sort((a, b) => a.time - b.time);
  if (!points.length || points[0].time > 0) points.unshift({ time: 0, value: 1, area: 0 });
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1], q = points[i];
    q.area = p.area + (q.time - p.time) * (p.value + q.value) / 2;
  }
  return points;
}

function sample(points, t, integrate = false) {
  let i = 0;
  while (i + 1 < points.length && points[i + 1].time <= t) i++;
  const a = points[i], b = points[i + 1], dt = t - a.time;
  const x = b ? dt / (b.time - a.time) : 0, delta = b ? b.value - a.value : 0;
  if (integrate) return a.area + dt * (a.value + delta * x * x * (1 - 0.5 * x));
  return a.value + delta * ease(x);
}

export class ScratchGestures {
  constructor(rate, list) {
    this.song = new SongClock(rate);
    this.notes = [];
    this.configure(list);
  }

  configure(list) {
    this.list = Array.isArray(list) ? list : [];
    this.live = this.list.some(g => g?.source === 'live');
    this.plan();
  }

  clock(clock, tempo, frame) {
    const song = this.song, bpm = song.clock?.bpm;
    if (tempo !== undefined) song.setTempo(tempo, frame);
    if (song.set(clock, frame) && clock) this.history = 0;
    if (tempo !== undefined || bpm !== clock?.bpm) this.plan();
    this.path = clock ? song.way() : null;
  }

  clear() {
    this.history = 0;
    this.index = -1;
    this.previousTime = -Infinity;
    this.previous = null;
    this.active = false;
    this.tail = 0;
    this.lastL = this.lastR = 0;
  }

  plan() {
    this.events = [];
    if (!this.song.clock) return;
    for (const { index, beat, level } of this.notes) {
      const g = this.list[index], slot = sources[g?.source] ?? g?.source;
      if (!Number.isInteger(slot) || slot < 0 || slot > sources.voice || !Number.isFinite(beat)) continue;
      const start = this.song.secondsTo(beat);
      const speed = curve(g.speed, this.song, beat, start, 6);
      const fader = curve(g.fader, this.song, beat, start, 1);
      const end = start + Math.max(speed.at(-1).time, fader.at(-1).time);
      if (end > start) this.events.push({ start, end, speed, fader, level, slot, cue: finite(g.startMs) / 1000 });
    }
    // One hand on one platter. A new note takes over at its exact onset.
    for (let i = 1; i < this.events.length; i++) {
      const prev = this.events[i - 1];
      prev.end = Math.min(prev.end, this.events[i].start);
    }
    this.index = -1;
  }

  process(deck, left, right, out, other, params, frame) {
    const { rate, clock } = this.song;
    const wet = params.wet[0], color = params.stylus[0] / 100;
    const edge = Math.max(0.002, params.faderCut[0] / 1000);
    const tailFrames = Math.round(rate * edge);
    let velocity = 0, fader = 0, pos = 0;
    for (let i = 0; i < out.length; i++) {
      const l = finite(left?.[i]), r = finite(right?.[i]);
      const w = deck.w++;
      deck.liveL[w & deck.liveMask] = l;
      deck.liveR[w & deck.liveMask] = r;
      this.history++;
      let now = -Infinity;
      if (clock && frame + i >= clock.frame - 0.5) {
        const dt = (frame + i - clock.frame) / rate;
        const { from, back, until, round } = this.path;
        now = dt < until ? from + dt : back + ((dt - until) % round);
      }
      if (now < this.previousTime) this.index = -1;

      while (this.index + 1 < this.events.length && this.events[this.index + 1].start <= now) this.index++;
      const event = this.events[this.index];
      let a = this.live ? l : 0, b = this.live ? r : 0;
      velocity = fader = 0;
      if (event && now >= event.start && now < event.end) {
        const t = now - event.start;
        const blend = ease(clamp(Math.min(t, event.end - now) / edge));
        const distance = sample(event.speed, t, true);
        velocity = sample(event.speed, t);
        const v = Math.abs(velocity);
        fader = sample(event.fader, t) * event.level * Math.min(1, v / 0.15);
        if (event.slot === 0) {
          // startMs is look-back on live material. Never read future or
          // stale samples when a seek starts inside the hand movement.
          const lag = Math.max(0, (t + event.cue - distance) * rate);
          pos = lag / deck.liveSize;
          if (lag < this.history - 2 && lag < deck.liveSize - 3) {
            const x = lag < 2 ? l : deck._readRingHermite(deck.liveL, w - lag);
            const y = lag < 2 ? r : deck._readRingHermite(deck.liveR, w - lag);
            const available = ease(clamp((Math.min(this.history - 2, deck.liveSize - 3) - lag) / tailFrames));
            a += available * blend * (x * fader - a);
            b += available * blend * (y * fader - b);
          }
        } else {
          const buf = deck.platters[event.slot] || deck.platters[2];
          const p = (event.cue + distance) * rate;
          pos = p / buf.length;
          const guard = clamp(Math.min(p, buf.length - p) / (rate * 0.002));
          const x = deck._readHermite(buf, p, buf.length) * guard;
          // Faster motion brightens both the voice and the surface noise
          // on the record. The short symmetric filter also works in reverse.
          const near = (deck._readHermite(buf, p - 2, buf.length) + deck._readHermite(buf, p + 2, buf.length)) * guard / 2;
          const sound = x + (x - near) * color * Math.min(1, v - 1);
          a += blend * (sound * fader - a);
          b += blend * (sound * fader - b);
        }
      }
      // Fade the last wet sample on stop or a loop through a held gesture.
      if ((!clock || now < this.previousTime) && this.previous && this.active) {
        this.tail = tailFrames;
        this.tailL = this.lastL;
        this.tailR = this.lastR;
      }
      this.active = Boolean(event && now < event.end);
      this.previous = clock;
      this.previousTime = now;
      if (this.tail) {
        const mix = ease(clamp(this.tail-- / tailFrames));
        a += (this.tailL - a) * mix;
        b += (this.tailR - b) * mix;
      }
      this.lastL = a;
      this.lastR = b;
      out[i] = l + wet * (a - l);
      if (other) other[i] = r + wet * (b - r);
      deck.meterPeak = Math.max(deck.meterPeak, Math.abs(a), Math.abs(b));
    }
    deck.meterFrames += out.length;
    if (deck.meterFrames >= rate / 30) {
      deck.port.postMessage({ type: 'platter', pos, vel: velocity, fader, peak: deck.meterPeak });
      deck.meterFrames = deck.meterPeak = 0;
    }
    return true;
  }
}
