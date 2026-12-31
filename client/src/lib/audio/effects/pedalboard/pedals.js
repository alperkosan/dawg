/**
 * The pedals of the Pedalboard as the page sees them. PEDALS and PARAMS mirror public/worklets/pedalboard/params.js, which a
 * page module cannot import; tests/worklets/pedalboard.test.js compares them.
 *
 * Where a pedal stands is a number like any knob: `driveAt: 2` is the second on the board, 0 is in the box.
 */
export const PEDALS = {
  gate: { name: 'Gate', paint: '#8B918C', knobs: [['Level', -55, -80, -25]] },
  comp: { name: 'Comp', paint: '#2F5F8A', dark: true, knobs: [['Sustain', 0.5, 0, 1], ['Level', 0, -15, 15]] },
  wah: { name: 'Wah', paint: '#1D1B1A', dark: true, knobs: [['Pos', 0.35, 0, 1], ['Touch', 0.5, 0, 1]] },
  drive: { name: 'Overdrive', paint: '#C98A1B', knobs: [['Gain', 0.45, 0, 1], ['Tone', 0.5, 0, 1], ['Level', 0, -15, 15]] },
  dist: { name: 'Distortion', paint: '#8C2A20', dark: true, knobs: [['Gain', 0.5, 0, 1], ['Tone', 0.5, 0, 1], ['Level', 0, -15, 15]] },
  fuzz: { name: 'Fuzz', paint: '#5A3560', dark: true, knobs: [['Gain', 0.6, 0, 1], ['Tone', 0.45, 0, 1], ['Level', 0, -15, 15]] },
  amp: { name: 'Amp', paint: '#26211E', dark: true, knobs: [['Voice', 1, 0, 2], ['Gain', 0.4, 0, 1], ['Bass', 0.5, 0, 1], ['Mid', 0.5, 0, 1], ['Treble', 0.5, 0, 1], ['Cab', 1, 0, 3], ['Level', 0, -15, 15]] },
  chorus: { name: 'Chorus', paint: '#2C7F86', dark: true, knobs: [['Rate', 0.8, 0.1, 6], ['Depth', 0.45, 0, 1], ['Mix', 0.5, 0, 1]] },
  phaser: { name: 'Phaser', paint: '#D5673A', dark: true, knobs: [['Rate', 0.4, 0.05, 6], ['Depth', 0.7, 0, 1], ['Edge', 0.35, 0, 0.85]] },
  trem: { name: 'Tremolo', paint: '#E6DAB9', knobs: [['Note', 1, 0, 3], ['Depth', 0.6, 0, 1]] },
  delay: { name: 'Delay', paint: '#25344F', dark: true, knobs: [['Note', 1, 0, 4], ['Repeats', 0.35, 0, 0.9], ['Mix', 0.25, 0, 1]] },
  reverb: { name: 'Reverb', paint: '#35604A', dark: true, knobs: [['Size', 0.45, 0, 1], ['Mix', 0.2, 0, 1]] },
};
export const KINDS = Object.keys(PEDALS);

const FIRST = { drive: [1, 0], amp: [2, 1], delay: [3, 0], reverb: [4, 1] }; // [place, footswitch]
export const PARAMS = [
  ['input', 0, -24, 24], ['output', 0, -24, 24],
  ...KINDS.flatMap((kind) => [
    [`${kind}At`, FIRST[kind]?.[0] ?? 0, 0, KINDS.length], [`${kind}On`, FIRST[kind]?.[1] ?? 1, 0, 1],
    ...PEDALS[kind].knobs.map(([name, ...range]) => [`${kind}${name}`, ...range]),
  ]),
];
export const defaultSettings = Object.fromEntries(PARAMS.map(([name, value]) => [name, value]));

/** The pedals on the board, in the order of the cable. */
export const orderOf = (v) => KINDS.filter((kind) => v[`${kind}At`] >= 0.5).sort((a, b) => v[`${a}At`] - v[`${b}At`]);

/** The settings that put these pedals on the board in this order, and the others in the box. */
export const placesOf = (order) => Object.fromEntries(KINDS.map((kind) => [`${kind}At`, order.indexOf(kind) + 1]));

export function moved(order, kind, to) {
  const rest = order.filter((k) => k !== kind);
  rest.splice(to, 0, kind);
  return rest;
}

/** A pedal from the box goes where a guitarist would put it: before the first one that usually comes after it. */
export function added(order, kind) {
  const next = order.findIndex((k) => KINDS.indexOf(k) > KINDS.indexOf(kind));
  return moved(order, kind, next < 0 ? order.length : next);
}

/** A whole board: rig({ comp: { Sustain: 0.6 }, amp: { Voice: 0 }, delay: { On: 0 } }), in this order. */
export function rig(pedals, rest = {}) {
  const set = { ...placesOf(Object.keys(pedals)), ...rest };
  for (const [kind, knobs] of Object.entries(pedals)) {
    set[`${kind}On`] = 1;
    for (const [name, value] of Object.entries(knobs)) set[`${kind}${name}`] = value;
  }
  return set;
}
