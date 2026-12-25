/** Plays a part of either song in a loop, switching between them without losing the place. */
const FADE = 0.02;

export function createReferencePlayer(context, output = context.destination) {
  let playing = null; // { source, gain, from, length, startedAt }

  const place = () => (playing ? (context.currentTime - playing.startedAt) % playing.length : 0);

  const stop = () => {
    if (!playing) return;
    const { source, gain } = playing;
    const now = context.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setTargetAtTime(0, now, FADE / 3);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
    source.stop(now + FADE * 2);
    playing = null;
  };

  /** `band` narrows it to a range of frequencies, `level` is in dB. */
  const play = ({ buffer, from, to, level = 0, band = null }) => {
    const length = Math.max(0.1, to - from);
    const at = place() % length;
    stop();
    const now = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = from;
    source.loopEnd = from + length;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.setTargetAtTime(10 ** (level / 20), now, FADE / 3);

    const filters = band ? [['highpass', band.from], ['highpass', band.from], ['lowpass', band.to], ['lowpass', band.to]].map(([type, hz]) => {
      const filter = context.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = hz;
      return filter;
    }) : [];
    [source, ...filters, gain, output].reduce((a, b) => { a.connect(b); return b; });
    source.start(now, from + at);
    playing = { source, gain, startedAt: now - at, length };
  };

  return { play, stop };
}
