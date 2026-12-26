/** The saturation in front of the filter of a Nova voice. */
const curves = new Map();
const steps = (drive) => Math.round(Math.max(0, Math.min(1, drive)) * 100);
// At this input the drive leaves the level alone, so the dial changes the colour and not the loudness
const EVEN = 0.35;

/** A routed drive needs something to push into. */
export const drivenBy = (drive = 0, routed = false) => (routed ? Math.max(0.15, drive) : drive > 0.001 ? drive : 0);

/** Folding of the overtones is audible at any drive; old projects only avoided it above 0.35. */
export const oversampled = (drive, voicing) => drive > (voicing === 0 ? 0.35 : 0);

/** Samples the filters of that oversampling (2x) hold the sound back. */
export const DRIVE_DELAY = 128;

export function driveCurve(drive, voicing) {
  const k = steps(drive);
  const key = voicing === 0 ? `old${k}` : k;
  if (!curves.has(key)) {
    // An odd length puts exact 0 in the middle: no DC
    curves.set(key, Float32Array.from({ length: 1025 }, (_, i) => {
      const x = (i - 512) / 512;
      const bent = x / (Math.PI + k * Math.abs(x));
      return (voicing === 0 ? ((3 + k) * Math.PI) / 9 : Math.PI + EVEN * k) * bent;
    }));
  }
  return curves.get(key);
}

/** How much quieter the old curve was. It has the same shape, so this makes a sound voiced with it whole again. */
export const oldDriveLoss = (drive) => ((3 + steps(drive)) * Math.PI) / 9 / (Math.PI + EVEN * steps(drive));
