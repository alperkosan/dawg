/**
 * What moves the pitch of a voice after it has started: the pitch wheel and vibrato of the
 * instrument's automation, and the note's own slide. All in cents, added to the voice's detune.
 */
export class VoicePitch {
  /** @param {AudioParam[]} params detune of everything that makes the voice's tone */
  constructor(context, params) {
    this.context = context;
    this.params = params.filter(Boolean); // buffer sources have no detune in every browser
    this.wheel = null;
    this.glide = null;
  }

  /** More params that move with it from now on. */
  join(params) {
    params.forEach((param) => {
      this.wheel?.connect(param);
      this.glide?.connect(param);
    });
    this.params.push(...params);
  }

  /** @param {AudioNode|null} wheel shared by all voices of the instrument */
  note(time, wheel, slide) {
    if (wheel && wheel !== this.wheel) {
      this.params.forEach((param) => wheel.connect(param));
      this.wheel = wheel;
    }
    if (!slide && !this.glide) return;
    if (!this.glide) {
      this.glide = this.context.createConstantSource();
      this.glide.offset.setValueAtTime(0, 0);
      this.params.forEach((param) => this.glide.connect(param));
      this.glide.start(time);
    }
    const { offset } = this.glide;
    offset.cancelScheduledValues(time);
    offset.setValueAtTime(0, time);
    if (!slide) return;
    offset.setValueAtTime(0, time + slide.after);
    offset.linearRampToValueAtTime(slide.cents, time + slide.after + slide.duration);
  }

  disconnect() {
    // The wheel outlives the voice, so it has to be told
    this.params.forEach((param) => {
      try { this.wheel?.disconnect(param); } catch { /* already gone */ }
    });
    this.glide?.stop();
    this.glide?.disconnect();
    this.wheel = null;
    this.glide = null;
  }
}

/** The same for a voice that is one buffer source. */
export function bendSource(context, source, time, params) {
  if (!params?.wheel && !params?.slide) return;
  const pitch = new VoicePitch(context, [source.detune]);
  pitch.note(time, params.wheel, params.slide);
  source.addEventListener('ended', () => pitch.disconnect());
}

/** A movement of its own for one note: cents, `step` seconds apart. */
export function moveSource(context, source, time, curve, step) {
  if (!source.detune) return; // not in every browser
  const hand = context.createConstantSource();
  hand.offset.setValueAtTime(curve[0], 0);
  hand.offset.setValueCurveAtTime(curve, time, (curve.length - 1) * step);
  hand.connect(source.detune);
  hand.start(time);
  source.addEventListener('ended', () => { hand.stop(); hand.disconnect(); });
}

/** Note settings: letting go fast shortens the release, down to half of it. */
export const releaseStretch = (velocity) => 1 - (Math.max(0, Math.min(127, velocity ?? 0)) / 127) * 0.5;
