/**
 * Idle gate for effect processors:  registerProcessor('x', gated(XProcessor, { hold: 2 }))
 *
 * 1. Tails. When nothing plays into a node the browser hands it an input without channels. Effects used to
 *    return right there, which cut reverbs and echoes off (always in exports, live whenever a channel fell
 *    silent). The gate hands them silence instead, so a tail ends by itself.
 * 2. Sleep. Once input and output have both been silent for `hold` seconds the effect is no longer run.
 *    The first block with sound wakes it in the same block, with its state intact.
 *
 * hold    longest silence the effect can still break by itself: its longest delay, or the time its
 *         envelopes need to settle
 * sleeps  false for effects whose clock must keep running on the beat
 *
 * An effect with a `slept(seconds)` is told how long it was not run, right before it is run again. One with a
 * `rests(parameters, frames)` hears of every block it is not run for, to follow a dial that moves meanwhile.
 */
const SILENCE = 1e-6; // -120 dBFS

function silent(ports) {
  for (let p = 0; p < ports.length; p++) {
    const port = ports[p];
    for (let c = 0; c < port.length; c++) {
      const channel = port[c];
      for (let i = 0; i < channel.length; i++) if (channel[i] > SILENCE || channel[i] < -SILENCE) return false;
    }
  }
  return true;
}

export function gated(Base, { hold = 2, sleeps = true } = {}) {
  return class extends Base {
    _quietFrames = 0;
    _asleep = 0; // frames
    _silence = [[new Float32Array(128), new Float32Array(128)], null];

    process(inputs, outputs, parameters) {
      const empty = !inputs[0] || inputs[0].length === 0;
      const quiet = empty && inputs.length < 2 ? true : silent(inputs);

      if (quiet && sleeps) {
        const frames = outputs[0]?.[0]?.length || 128;
        if (this._quietFrames >= hold * sampleRate) {
          this._asleep += frames;
          this.rests?.(parameters, frames);
          return true; // outputs arrive zeroed
        }
        super.process(empty ? this._padded(inputs, frames) : inputs, outputs, parameters);
        this._quietFrames = silent(outputs) ? this._quietFrames + frames : 0;
        return true;
      }

      this._quietFrames = 0;
      if (this._asleep) {
        this.slept?.(this._asleep / sampleRate);
        this._asleep = 0;
      }
      super.process(empty ? this._padded(inputs, outputs[0]?.[0]?.length || 128) : inputs, outputs, parameters);
      return true;
    }

    /** The same inputs with two silent channels on the main one */
    _padded(inputs, frames) {
      if (this._silence[0][0].length !== frames) this._silence = [[new Float32Array(frames), new Float32Array(frames)]];
      this._silence.length = Math.max(1, inputs.length);
      for (let i = 1; i < inputs.length; i++) this._silence[i] = inputs[i];
      return this._silence;
    }
  };
}
