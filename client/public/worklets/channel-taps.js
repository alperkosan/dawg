/** Keeps what every input plays, from the first sample to the last, for looking at the channels of a render one by one. */
class ChannelTaps extends AudioWorkletProcessor {
  constructor({ numberOfInputs, processorOptions: { length } }) {
    super();
    this.length = length;
    this.sounds = Array.from({ length: numberOfInputs }, () => null); // a channel that stays silent takes no room
  }

  process(inputs) {
    if (!this.sounds) return false;
    inputs.forEach((input, i) => {
      if (!input.length) return;
      this.sounds[i] ||= [new Float32Array(this.length), new Float32Array(this.length)];
      const room = Math.min(input[0].length, this.length - currentFrame);
      if (room > 0) this.sounds[i].forEach((kept, side) => kept.set((input[side] || input[0]).subarray(0, room), currentFrame));
    });
    if (currentFrame + 128 < this.length) return true;
    this.port.postMessage(this.sounds, this.sounds.flatMap((pair) => pair?.map((x) => x.buffer) || []));
    this.sounds = null;
    return false;
  }
}

registerProcessor('channel-taps', ChannelTaps);
