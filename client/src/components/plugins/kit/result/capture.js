import { followInsert } from '@/lib/audio/effects/songTempo';

export function locationOf(result, index, t) {
  const { clock, a } = result;
  const at = beatAt(clock, a.hits[index].t);
  const step = Math.round(at * 4);
  return t(step % 4 ? 'pressure.off' : 'pressure.where', {
    bar: Math.floor(step / 4 / clock.bar) + 1, beat: Math.floor(step / 4) % clock.bar + 1,
  });
}

export function beatAt({ bpm, beats, start, end }, seconds) {
  const beat = beats + seconds * bpm / 60;
  return end != null && beat >= end ? start + (beat - end) % (end - start) : beat;
}

export function grid(clock, duration) {
  const marks = [];
  let offset = 0;
  while (offset < duration * clock.bpm / 60 - 1e-6) {
    const beat = beatAt(clock, (offset + 1e-7) * 60 / clock.bpm);
    const next = Math.ceil(beat - 1e-6);
    if (Math.abs(next - beat) < 1e-6) marks.push({ beat: next, x: offset * 60 / clock.bpm / duration });
    offset += Math.max(1e-6, Math.min(Math.floor(beat) + 1, clock.end ?? Infinity) - beat + 1e-7);
  }
  return marks;
}

// The audio frame, not the arrival time of the message, places each block on the song.
export class Capture {
  constructor(rate, emit) {
    this.rate = rate;
    this.emit = emit;
  }

  push({ data, frame, used, keyed }, clock) {
    const { rate } = this;
    // A wrap callback can arrive before the last batch straddling the locator.
    const anchor = Math.round(clock.time * rate);
    if (this.clock && frame === this.next && frame < anchor && clock.end != null &&
      clock.beats === clock.start && clock.bpm === this.clock.bpm && clock.start === this.clock.start && clock.end === this.clock.end) {
      const position = beatAt(this.clock, (this.total + anchor - frame) / rate);
      if (Math.min(Math.abs(position - clock.start), Math.abs(position - clock.end)) < 0.001) {
        clock = { ...this.clock, time: (frame - this.total) / rate };
      }
    }
    const skip = Math.max(0, Math.round(clock.time * rate) - frame);
    if (skip >= used) return;
    const beats = beatAt(clock, (frame + skip) / rate - clock.time);
    const expected = this.clock && beatAt(this.clock, this.total / rate);
    if (frame + skip !== this.next || this.clock?.bpm !== clock.bpm || this.clock.bar !== clock.bar ||
      this.clock.end !== clock.end || this.clock.start !== clock.start || Math.abs(expected - beats) > 0.001) {
      this.clock = { ...clock, beats };
      const beat = rate * 60 / clock.bpm;
      const loop = clock.end == null ? Infinity : clock.end - clock.start;
      this.length = Math.round(Math.max(rate * 0.12, beat * Math.min(loop, 2 * clock.bar)));
      this.step = Math.min(this.length, Math.round(beat * clock.bar));
      // A two-bar loop should not swap its left and right halves on every repeat.
      this.refresh = loop <= 2 * clock.bar ? this.length : this.step;
      this.ring = Array.from({ length: 4 }, () => new Float32Array(this.length));
      this.total = 0;
      this.until = Math.min(this.step, Math.round(beat));
      this.keyed = false;
    }
    this.next = frame + used;
    this.keyed ||= keyed;
    for (let i = skip; i < used;) {
      const at = this.total % this.length;
      const count = Math.min(used - i, this.length - at, this.until - this.total);
      for (let c = 0; c < (this.keyed ? 4 : 2); c++) {
        const from = c * data.length / 4 + i;
        this.ring[c].set(data.subarray(from, from + count), at);
      }
      this.total += count;
      i += count;
      if (this.total === this.until) {
        this.snapshot(this.total >= this.length);
        this.until = this.total < this.step ? this.step : this.total < this.length ? this.length : this.total + this.refresh;
      }
    }
  }

  snapshot(complete, last = false) {
    const n = Math.min(this.total, this.length);
    if (!(n >= this.rate / 10)) return;
    const at = this.total < this.length ? 0 : this.total % n;
    const channels = this.ring.slice(0, this.keyed ? 4 : 2).map(buffer => {
      const samples = new Float32Array(n);
      samples.set(buffer.subarray(at, n));
      samples.set(buffer.subarray(0, at), n - at);
      return samples;
    });
    const clock = { ...this.clock, beats: beatAt(this.clock, (this.total - n) / this.rate) };
    this.emit({ channels: channels.slice(0, 2), key: this.keyed ? channels.slice(2) : null,
      rate: this.rate, bpm: clock.bpm, clock, complete: complete || last && this.total >= this.length, last });
  }
}

export function tapInput(node, emit, lab = false) {
  const port = node.port;
  const draining = [];
  let clock, capture = new Capture(node.context.sampleRate, emit);
  const receive = ({ data }) => {
    // The last partial batch precedes insertEnd on the same port, even on a rapid restart.
    if (data.type === 'insertEnd') draining.shift()?.capture.snapshot(false, true);
    if (data.type !== 'insertInput') return;
    if (draining.length) draining[0].capture.push(data, draining[0].clock);
    else if (clock) capture.push(data, clock);
  };
  port.addEventListener('message', receive);
  port.start?.();
  const detach = followInsert(node, next => {
    if (lab) next = { time: 0, beats: 0, bpm: 120, bar: 4, start: 0, end: 4 };
    if (Boolean(next) !== Boolean(clock)) {
      port.postMessage({ type: 'listenInput', on: Boolean(next), drain: !next });
      if (!next) {
        draining.push({ clock, capture });
        capture = new Capture(node.context.sampleRate, emit);
      }
    }
    clock = next;
  });
  return () => {
    detach();
    port.removeEventListener('message', receive);
    if (clock) port.postMessage({ type: 'listenInput', on: false });
  };
}
