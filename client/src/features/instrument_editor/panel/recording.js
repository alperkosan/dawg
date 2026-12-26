/** The recording a key plays: the nearest one, and among those the one for this strength. */
export function recordingFor(samples = [], note = 60, velocity = 100) {
  const fits = (s) => !s.velocityRange || (velocity >= s.velocityRange.min && velocity <= s.velocityRange.max);
  return samples.filter(fits).reduce((best, s) => (!best || Math.abs(s.midiNote - note) < Math.abs(best.midiNote - note) ? s : best), null);
}

/** How loud the envelope lets the sound be, `t` seconds after the key went down and `off` seconds after which it was let go. */
export function envelopeAt(v, t, off = Infinity) {
  if (t < 0) return 0;
  const on = v.envelopeEnabled;
  const attack = on ? v.attack / 1000 : 0;
  const decay = on ? v.decay / 1000 : 0;
  const rest = on ? v.sustain / 100 : 1;
  const level = t < attack ? t / attack : t < attack + decay ? 1 - (1 - rest) * ((t - attack) / decay) : rest;
  const release = on ? v.release / 1000 : 0.2;
  if (t <= off) return level;
  const gone = (t - off) / release;
  if (on && v.releaseShape === 'natural') return gone < 1 ? level * 0.001 ** gone : 0;
  return level * Math.max(0, 1 - gone);
}
