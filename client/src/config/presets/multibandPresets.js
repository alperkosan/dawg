/** Presets of the multiband compressor. The lines were set on finished songs, on channels whose peaks lie
 * between -8 and 0 dB; on a quiet one they have to come down. */
const band = (i, threshold, ratio, attack, release, gain = 0) => ({ [`band${i}Threshold`]: threshold, [`band${i}Ratio`]: ratio, [`band${i}Attack`]: attack, [`band${i}Release`]: release, [`band${i}Gain`]: gain });
const only = (count, ...on) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`band${i + 1}On`, on.includes(i + 1) ? 1 : 0]));
const preset = (id, name, category, description, tags, settings) => ({ id: `multiband-${id}`, name, category, description, tags, author: 'DAWG Factory', settings });

export const multibandPresets = [
  preset('glue', 'Calm master', 'Master', 'A dB or two in every part, slowly', ['master', 'glue', 'yumuşak'], { count: 4, cut1: 120, cut2: 800, cut3: 5000, knee: 10, ...band(1, -11, 1.6, 30, 220), ...band(2, -14, 1.5, 30, 200), ...band(3, -17, 1.5, 20, 160), ...band(4, -20, 1.5, 10, 120) }),
  preset('bass', 'Even bass', 'Bass', 'Every note of the bass as loud as the next, the rest stays', ['bas', '808', 'sub', 'dengeli'], { count: 3, cut1: 140, cut2: 2500, knee: 6, ...only(3, 1), ...band(1, -16, 3, 20, 140, 2) }),
  preset('boom', 'Kick without the boom', 'Drums', 'Holds the low end of a drum group after the hit', ['davul', 'drum', 'bus', 'boom'], { count: 3, cut1: 110, cut2: 3000, knee: 4, ...only(3, 1), ...band(1, -11, 3, 25, 90) }),
  preset('voice', 'Voice that stays close', 'Vocal', 'Holds the chest and the harsh part each on its own', ['vokal', 'vocal', 'harsh', 'sert'], { count: 4, cut1: 220, cut2: 1800, cut3: 6500, knee: 8, ...only(4, 1, 3), ...band(1, -23, 2.5, 12, 160), ...band(3, -24, 2.5, 4, 90) }),
  preset('sharp', 'Softer top', 'Mix', 'Only what gets sharp comes down, dull moments stay as they are', ['tiz', 'cymbal', 'zil', 'harsh', 'bright'], { count: 3, cut1: 200, cut2: 5500, knee: 8, ...only(3, 3), ...band(3, -23, 2.5, 2, 80) }),
];
