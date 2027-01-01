import { isBass808 } from '@/config/instrumentNames';
import { savedRackLevel } from '@/lib/audio/rackLevel';
import { savedOwnSwing } from '@/lib/audio/swing';
import { pickPatch } from '@/lib/audio/synth/synthPatch';
import { createDefaultSampleChopPattern } from '@/lib/audio/instruments/sample/sampleChopUtils.js';

/** The instrument of a channel, from a preset, a sample or a saved project. */
export function newInstrument(source, { id, name, mixerTrackId }) {
  const type = source.type || 'sample';
  return {
    id,
    name,
    type,
    color: source.color || '#888888',
    notes: [],
    mixerTrackId,
    envelope: source.envelope || { attack: 0.001, decay: 0.01, sustain: 1.0, release: 0.01 }, // not applied unless envelopeEnabled is true
    envelopeEnabled: source.envelopeEnabled !== undefined ? source.envelopeEnabled : false, // off: a sample keeps its natural character
    precomputed: {},
    effectChain: source.effectChain || [],
    isMuted: source.isMuted !== undefined ? source.isMuted : false,
    cutItself: source.cutItself ?? isBass808(source), // an 808 line is one voice; its tails would pile up
    pianoRoll: source.pianoRoll !== undefined ? source.pianoRoll : true,
    // The sound the instrument was saved with (see synthPatch.js)
    ...pickPatch(type, source),
    ...(savedOwnSwing(source.swing) !== undefined && { swing: savedOwnSwing(source.swing) }),
    ...savedRackLevel(source),
    ...(source.presetId && { presetId: source.presetId }),
    // Type-specific fields
    ...(source.url && { url: source.url }),
    ...(source.multiSamples && { multiSamples: source.multiSamples }),
    ...(source.presetName && { presetName: source.presetName }),
    ...(source.baseNote && { baseNote: source.baseNote }),
    ...(source.assetId && { assetId: source.assetId }),
    ...(source.audioBuffer && { audioBuffer: source.audioBuffer }),
    ...(type === 'sample' && { sampleChop: createDefaultSampleChopPattern(), sampleChopMode: 'standard' }),
  };
}

/** "Kick" is followed by "Kick 2", and that by "Kick 3". */
export function nextName(name, taken) {
  const base = name.replace(/ \d+$/, '') || name;
  let n = 2;
  while (taken.includes(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}
