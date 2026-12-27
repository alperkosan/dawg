/** Lets a record be heard while the song stands still: the sound of the channel, from where it enters the Crate, on its usual way out. */

export class Audition {
  constructor(node) { this.node = node; this.playing = null; }

  /** @param {{ x: Float32Array[], rate: number }} sound */
  start(sound) {
    const input = this.node?.inputNode, { context } = this.node || {};
    if (this.playing || !input || !sound) return false;
    if (context.state === 'suspended') context.resume(); // the studio rests after a while
    const buffer = new AudioBuffer({ length: sound.x[0].length, numberOfChannels: 2, sampleRate: sound.rate }), gain = context.createGain(), source = context.createBufferSource();
    sound.x.forEach((side, i) => buffer.copyToChannel(side, i));
    source.buffer = buffer;
    source.loop = true;
    gain.gain.setValueAtTime(0, context.currentTime);
    gain.gain.linearRampToValueAtTime(1, context.currentTime + 0.01);
    source.connect(gain).connect(input);
    source.start();
    this.playing = { source, gain };
    return true;
  }

  /** @param {boolean} lift the needle goes up, unless the song has just taken over */
  stop(lift = true) {
    if (!this.playing) return;
    const { source, gain } = this.playing, { context } = this.node, now = context.currentTime;
    this.playing = null;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(1, now);
    gain.gain.linearRampToValueAtTime(0, now + 0.03);
    source.stop(now + 0.05);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
    if (lift) setTimeout(() => { if (!this.playing) this.node.port?.postMessage({ type: 'reset' }); }, 60);
  }
}
