// Test-only stereo tap. The output remains silent.
class NovaCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.port.onmessage = ({ data: { from, length } }) => {
      this.from = from;
      this.pcm = [new Float32Array(length), new Float32Array(length)];
    };
  }

  process([input], [output]) {
    if (!this.pcm) return true;
    const offset = currentFrame - this.from;
    const first = Math.max(0, -offset);
    const last = Math.min(output[0].length, this.pcm[0].length - offset);
    if (last > first) {
      this.pcm.forEach((channel, c) => {
        if (input[c]) channel.set(input[c].subarray(first, last), offset + first);
      });
    }
    if (offset + output[0].length < this.pcm[0].length) return true;
    this.port.postMessage(this.pcm, this.pcm.map(channel => channel.buffer));
    return false;
  }
}
registerProcessor('nova-capture', NovaCapture);
