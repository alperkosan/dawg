/** The four macros every factory sound comes with. All start closed, so the sound itself is unchanged. */
const up = (path, to) => ({ path, to });
const macro = (name, ...targets) => ({ name, value: 0, targets: targets.filter(Boolean) });

// Raising a highpass takes the body away instead of adding light
const bright = (p) => macro('Bright', !p.filter.type.startsWith('highpass') && up('filter.cutoff', Math.min(16000, p.filter.cutoff * 4)), up('effects.eq.high', Math.min(12, (p.effects.eq?.high || 0) + 6)));
const drive = (p) => macro('Drive', up('effects.drive', 0.75), up('filter.drive', Math.max(0.5, p.filter.drive || 0)));
const bite = (p) => macro('Bite', up('filter.resonance', Math.max(9, p.filter.resonance + 6)), up('filter.envelopeAmount', Math.min(12000, p.filter.envelopeAmount + 2500)));
const long = (p) => macro('Long', up('amplitudeEnvelope.decay', Math.min(5, p.amplitudeEnvelope.decay * 2.5)), up('amplitudeEnvelope.release', Math.min(6, p.amplitudeEnvelope.release * 3)));
const echo = () => macro('Echo', up('effects.delay.wet', 0.6), up('effects.delay.feedback', 0.6));
const space = () => macro('Space', up('effects.reverb.wet', 0.85));
const morph = (p) => macro('Morph', ...p.oscillators.map((o, i) => o.waveformB && up(`oscillators.${i}.morph`, 1)));
const drift = () => macro('Drift', up('modSlots.0.amount', 0.3));

const SETS = {
  Keys: [bright, long, echo, space],
  Pluck: [bright, long, echo, space],
  Lead: [bright, drive, echo, space],
  Pad: [bright, morph, drift, space],
  Bass: [bright, drive, bite, long],
  FX: [bright, long, echo, space],
};

/** A sound with a second waveform always gets its Morph macro. */
export function factoryMacros(preset, category) {
  const set = SETS[category] || SETS.Keys;
  const morphs = preset.oscillators.some((o) => o.waveformB);
  const list = set.filter((m) => m !== morph || morphs).filter((m) => m !== drift || preset.modulation?.length);
  if (morphs && !list.includes(morph)) list.splice(1, 1, morph);
  return list.map((m) => m(preset));
}
