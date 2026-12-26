// Copy the insert input before detection. Transfer in batches, independent of the display clock.
export class InputTap {
  constructor(port) {
    this.port = port;
    this.used = 0;
  }

  push(input, key, frame) {
    const size = input[0].length;
    if (!this.used) {
      this.frame = frame;
      this.data = new Float32Array(size * 16 * 4);
      this.stride = size * 16;
      this.keyed = false;
    }
    const { data, used, stride } = this;
    data.set(input[0], used);
    data.set(input[1] || input[0], stride + used);
    if (key?.[0]) {
      this.keyed = true;
      data.set(key[0], 2 * stride + used);
      data.set(key[1] || key[0], 3 * stride + used);
    }
    this.used += size;
    if (this.used === stride) this.flush();
  }

  flush() {
    if (!this.used) return;
    const { data, frame, used, keyed } = this;
    this.port.postMessage({ type: 'insertInput', data, frame, used, keyed }, [data.buffer]);
    this.used = 0;
  }
}
