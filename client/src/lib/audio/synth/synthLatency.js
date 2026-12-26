import { DRIVE_DELAY, drivenBy, oversampled } from './novaDrive.js';

/**
 * Samples between a note and its sound. The limiter at the end of a synth looks 6 ms ahead, as every
 * DynamicsCompressorNode does, and the drive waits for the filters of its oversampling (2x: 128, 4x: 192).
 */
export function synthLatency(type, preset, rate) {
  if (type !== 'zenith' && type !== 'vasynth' && type !== 'synth') return 0;
  const limiter = Math.floor(0.006 * rate);
  const { voicing, filter, modulation, modSlots } = preset || {}; // a running synth, or its patch
  if (type !== 'zenith') return limiter + (filter?.drive > 0.001 ? 192 : 0);
  const routed = (modulation || modSlots || []).some((slot) => slot?.enabled && slot.source && slot.destination === 'filter.drive');
  return limiter + (oversampled(drivenBy(filter?.drive, routed), voicing) ? DRIVE_DELAY : 0);
}
