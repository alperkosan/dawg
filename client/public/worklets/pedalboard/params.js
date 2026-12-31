/**
 * Every pedal of the Pedalboard and its knobs: [name, default, lowest, highest]. Plain numbers, so a knob, a footswitch and the
 * place of a pedal are saved, undone, automated and exported like any setting. `At` is the place in the chain (0: in the box),
 * `On` is the footswitch. src/lib/audio/effects/pedalboard/pedals.js holds the same table for the page; a test compares them.
 */
export const PEDALS = {
  gate: [['Level', -55, -80, -25]],
  comp: [['Sustain', 0.5, 0, 1], ['Level', 0, -15, 15]],
  wah: [['Pos', 0.35, 0, 1], ['Touch', 0.5, 0, 1]],
  drive: [['Gain', 0.45, 0, 1], ['Tone', 0.5, 0, 1], ['Level', 0, -15, 15]],
  dist: [['Gain', 0.5, 0, 1], ['Tone', 0.5, 0, 1], ['Level', 0, -15, 15]],
  fuzz: [['Gain', 0.6, 0, 1], ['Tone', 0.45, 0, 1], ['Level', 0, -15, 15]],
  amp: [['Voice', 1, 0, 2], ['Gain', 0.4, 0, 1], ['Bass', 0.5, 0, 1], ['Mid', 0.5, 0, 1], ['Treble', 0.5, 0, 1], ['Cab', 1, 0, 3], ['Level', 0, -15, 15]],
  chorus: [['Rate', 0.8, 0.1, 6], ['Depth', 0.45, 0, 1], ['Mix', 0.5, 0, 1]],
  phaser: [['Rate', 0.4, 0.05, 6], ['Depth', 0.7, 0, 1], ['Edge', 0.35, 0, 0.85]],
  trem: [['Note', 1, 0, 3], ['Depth', 0.6, 0, 1]],
  delay: [['Note', 1, 0, 4], ['Repeats', 0.35, 0, 0.9], ['Mix', 0.25, 0, 1]],
  reverb: [['Size', 0.45, 0, 1], ['Mix', 0.2, 0, 1]],
};
export const KINDS = Object.keys(PEDALS);

/** What stands on a board nobody has touched yet: [place, footswitch] */
const FIRST = { drive: [1, 0], amp: [2, 1], delay: [3, 0], reverb: [4, 1] };

export const PARAMS = [
  ['input', 0, -24, 24], ['output', 0, -24, 24],
  ...KINDS.flatMap((kind) => [
    [`${kind}At`, FIRST[kind]?.[0] ?? 0, 0, KINDS.length], [`${kind}On`, FIRST[kind]?.[1] ?? 1, 0, 1],
    ...PEDALS[kind].map(([name, ...range]) => [`${kind}${name}`, ...range]),
  ]),
];

export const TREMOLO_BEATS = [1, 0.5, 1 / 3, 0.25];
export const DELAY_BEATS = [1, 0.75, 0.5, 0.25, 0]; // 0: a slap of 110 ms, whatever the tempo
