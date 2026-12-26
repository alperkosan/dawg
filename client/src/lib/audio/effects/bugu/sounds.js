/**
 * The twelve sounds of Buğu as data. `takes` are three more versions of a sound: what differs from the first.
 *
 * breath: beats (length), level (dB against the note), curve, decay (its room), low/high (Hz), shimmer, every (n phrases), amount
 * colour: heat, far/near (Hz, top of the far and the near layer), low, grain/bits/hold (old sampler), wear, dust, soft (melts the
 *         attack), narrow, drift (slow move of `far`, octaves), drops (tape dropouts), resonance, filter (model), dry (dB of the near layer far away)
 * motion: bend (tape), flutter, chorus.., swing/swingBeats (level follows the beat), pan, phaser, octave, slow (halftime)
 * trace:  echo, room, their levels, duck (dB while a note is struck), duckBeats, low, clear (false: a new chord does not end the old trace)
 *
 * Raise VERSION when a recipe changes, and keep the old one readable: projects store ids and differences, not recipes.
 */
export const VERSION = 1;
export const SHELVES = ['lead', 'back', 'vocal', 'intro'];

const RECIPES = [
  {
    id: 'kitchen', name: 'Mutfak Işığı', shelf: 'lead', distance: 0.34,
    breath: { beats: 0.375, level: -8, decay: 0.9, low: 320, high: 6500, amount: 0.75, curve: 1.9 },
    colour: { heat: 0.55, far: 1150, near: 3600, low: 150, dry: -3, grain: 0.1, bits: 12, wear: 0.2, dust: 0.04, soft: 0.6, resonance: 0.32 },
    motion: { bend: 0.36, flutter: 0.08, swing: 0.16, swingBeats: 2 },
    trace: { echo: { note: 1, feedback: 0.12, bounce: 0.1, high: 1900, tape: 1 }, room: { kind: 0, size: 0.3, decay: 0.55, damping: 0.45, high: 4200, width: 0.8, preDelay: 0.004 }, echoGain: 0.55, roomGain: 1.9, duck: 1.5, low: 200 },
    takes: [
      { colour: { heat: 0.75, far: 900 }, motion: { bend: 0.5 } },
      { breath: { beats: 0.5 }, trace: { room: { kind: 4, decay: 1.5, size: 0.75 }, roomGain: 0.75 } },
      { motion: { chorus: 0.38, chorusRate: 0.8 }, trace: { echo: { note: 6, feedback: 0.3 }, echoGain: 0.34 } },
    ],
  },
  {
    id: 'street', name: 'Boş Cadde', shelf: 'lead', distance: 0.5,
    breath: { beats: 0.5, level: -5, decay: 1.8, low: 280, amount: 0.85 },
    colour: { heat: 0.42, far: 3600, near: 13000, low: 230, dry: -3, grain: 0.2, bits: 12, hold: 1.6, wear: 0.1, dust: 0.03, drift: 0.5 },
    motion: { bend: 0.26, chorus: 0.16 },
    trace: { echo: { note: 6, feedback: 0.52, bounce: 0.95, high: 3000, wobble: 0.25, heat: 0.3, tape: 1 }, room: { kind: 2, size: 0.8, decay: 2.4, damping: 0.35, fromEcho: 0.8 }, echoGain: 2.4, roomGain: 1.1, duck: 7, low: 340 },
    takes: [
      { trace: { echo: { note: 3, feedback: 0.45 } } },
      { motion: { pan: 0.5, swingBeats: 2 }, trace: { echo: { note: 8, feedback: 0.6, bounce: 1 }, echoGain: 1.6 } },
      { breath: { beats: 0.75 }, colour: { far: 1500, heat: 0.5 }, trace: { echo: { note: 7, feedback: 0.42, diffusion: 0.5 }, roomGain: 0.8 } },
    ],
  },
  {
    id: 'ferry', name: 'Son Vapur', shelf: 'lead', distance: 0.5,
    breath: { beats: 0.625, level: -5, decay: 2.2, low: 240, high: 5000, amount: 0.85 },
    colour: { heat: 0.25, far: 1700, low: 100, dry: -5, wear: 0.3, dust: 0, drift: 0.8, grain: 0.1 },
    motion: { bend: 0.85, flutter: 0.15, chorus: 0.65, chorusRate: 0.3, chorusDepth: 0.95, swing: 0.6, swingBeats: 4 },
    trace: { echo: { note: 3, feedback: 0.3, bounce: 0.6, high: 2200, wobble: 0.5, tape: 1 }, room: { kind: 1, size: 0.9, decay: 3, damping: 0.5, motion: 0.8 }, echoGain: 0.7, roomGain: 1.2, duck: 5, low: 240 },
    takes: [
      { motion: { swing: 0.8, swingBeats: 2 } },
      { colour: { wear: 0.5 }, motion: { bend: 1, chorus: 0.3 } },
      { colour: { far: 3000 }, motion: { phaser: 0.45, chorus: 0.25 }, trace: { room: { decay: 4.2 } } },
    ],
  },
  {
    id: 'snow', name: 'Kar Sesi', shelf: 'back', distance: 0.72,
    breath: { beats: 0.75, level: -4, decay: 3, low: 420, shimmer: 0.25, amount: 0.9, curve: 1.5 },
    colour: { heat: 0.06, far: 3300, low: 240, dry: -9, soft: 1, wear: 0.1 },
    motion: { bend: 0.12, chorus: 0.45, chorusRate: 0.25, chorusDepth: 0.7 },
    trace: { echo: { note: 4, feedback: 0.35, bounce: 1, high: 5000, diffusion: 1 }, room: { kind: 1, size: 1, decay: 5.5, damping: 0.18, width: 1, shimmer: 0.22, preDelay: 0.03, high: 13000 }, echoGain: 0.6, roomGain: 2.4, duck: 3, low: 380 },
    takes: [
      { trace: { room: { shimmer: 0.5, decay: 7 } } },
      { colour: { far: 2200, low: 160 }, trace: { room: { damping: 0.6, shimmer: 0 }, low: 260 } },
      { motion: { swing: 0.45, swingBeats: 1 }, trace: { roomGain: 1.8 } },
    ],
  },
  {
    id: 'lake', name: 'Göl Dibi', shelf: 'back', distance: 0.7,
    breath: { beats: 0.75, level: -6, decay: 2.4, low: 160, high: 1500, amount: 0.95 },
    colour: { heat: 0.3, far: 430, near: 2800, low: 50, dry: -9, filter: 1, resonance: 0.4, drift: 1.1, soft: 0.6 },
    motion: { bend: 0.4, chorus: 0.5, chorusRate: 0.2, chorusDepth: 0.9, octave: { semitones: -12, level: 0.45, dry: 0.85 } },
    trace: { echo: { note: 7, feedback: 0.5, bounce: 0.7, high: 900, wobble: 0.6, tape: 1 }, room: { kind: 1, size: 1, decay: 4, damping: 0.95, high: 2000 }, echoGain: 0.5, roomGain: 0.8, duck: 3, low: 130 },
    takes: [
      { colour: { far: 650, drift: 2, resonance: 0.55 } },
      { colour: { far: 560 }, motion: { octave: { level: 0.9, dry: 0.5 } } },
      { colour: { far: 520 }, motion: { swing: 0.6, swingBeats: 0.5 } },
    ],
  },
  {
    id: 'shore', name: 'Karşı Kıyı', shelf: 'back', distance: 0.62,
    breath: { beats: 0.5, level: -6, decay: 1.6, low: 420, amount: 0.8 },
    colour: { heat: 0.14, far: 3400, low: 240, dry: -4, wear: 0.12, grain: 0.12 },
    motion: { bend: 0.1, chorus: 0.2, swing: 1, swingBeats: 0.5, pan: 0.85 },
    trace: { echo: { note: 6, feedback: 0.55, bounce: 1, high: 4200, diffusion: 0.35 }, room: { kind: 2, size: 0.9, decay: 2.8, damping: 0.3 }, echoGain: 1.2, roomGain: 0.7, duck: 2, low: 340 },
    takes: [
      { motion: { swingBeats: 0.25 } },
      { motion: { swingBeats: 1, swing: 1, pan: 0.9 } },
      { colour: { far: 2300 }, motion: { swingBeats: 1 / 3, phaser: 0.35 } },
    ],
  },
  {
    id: 'pillow', name: 'Yastık', shelf: 'vocal', distance: 0.6,
    breath: { beats: 0.375, level: -10, decay: 1.2, low: 300, high: 3500, amount: 0.6 },
    colour: { heat: 0.1, far: 640, near: 1700, low: 90, dry: -8, soft: 0.95, narrow: 0.35, wear: 0.08 },
    motion: { bend: 0.14, chorus: 0.75, chorusRate: 0.32, chorusDepth: 0.6, swing: 0.4, swingBeats: 2 },
    trace: { echo: { note: 2, feedback: 0.2, bounce: 1, high: 1800 }, room: { kind: 4, size: 0.7, decay: 1.6, damping: 0.75, width: 1, high: 3200 }, echoGain: 0.5, roomGain: 1.5, duck: 9, duckBeats: 1, low: 260 },
    takes: [
      { colour: { far: 1700, narrow: 0.35 } },
      { colour: { soft: 0.9 }, trace: { room: { decay: 3, kind: 1 }, roomGain: 2 } },
      { motion: { swing: 0.35, swingBeats: 2, chorus: 0.6 } },
    ],
  },
  {
    id: 'smoke', name: 'Duman', shelf: 'vocal', distance: 0.62,
    breath: { beats: 0.5, level: -7, decay: 0.8, low: 420, high: 2600, amount: 0.8 },
    colour: { heat: 0.8, far: 1500, near: 1900, low: 620, dry: -7, grain: 1, bits: 7, hold: 3.4, wear: 0.25, dust: 0.12, filter: 3 },
    motion: { bend: 0.12, flutter: 0.05 },
    trace: { echo: { note: 2, feedback: 0.34, bounce: 0.2, high: 1700, heat: 0.6, tape: 1 }, room: { kind: 0, size: 0.35, decay: 0.6, damping: 0.6, high: 2600, width: 0.5 }, echoGain: 0.35, roomGain: 0.6, duck: 6, low: 380 },
    takes: [
      { colour: { bits: 6, hold: 5, far: 1900 } },
      { colour: { low: 180, far: 1900 }, motion: { octave: { semitones: -12, level: 0.9, dry: 0.25 } } },
      { colour: { dust: 0.55, heat: 0.45 }, trace: { room: { kind: 3, decay: 1.6 }, roomGain: 0.95 } },
    ],
  },
  {
    id: 'voile', name: 'Tül', shelf: 'vocal', distance: 0.68,
    breath: { beats: 0.625, level: -7, decay: 2.2, low: 900, shimmer: 0.3, amount: 0.8 },
    colour: { heat: 0.03, far: 9000, near: 14000, low: 1000, dry: -5, soft: 0.9, narrow: 0.1 },
    motion: { bend: 0.08, chorus: 0.5, chorusRate: 0.7, chorusDepth: 0.4, octave: { semitones: 12, level: 0.25, dry: 1, low: 1500 }, swing: 0.75, swingBeats: 1 },
    trace: { echo: { note: 8, feedback: 0.45, bounce: 1, high: 7500, diffusion: 0.6 }, room: { kind: 2, size: 0.85, decay: 2.6, damping: 0.08, width: 1, high: 15000 }, echoGain: 0.45, roomGain: 0.95, duck: 7, low: 650 },
    takes: [
      { motion: { swing: 0.75, swingBeats: 0.5 } },
      { motion: { octave: { level: 0.6, dry: 0.6 }, pan: 0.5, swingBeats: 2 }, trace: { room: { decay: 4.5 } } },
      { colour: { low: 340, far: 5200 }, motion: { octave: null, phaser: 0.5 } },
    ],
  },
  {
    id: 'sleep', name: 'Yarım Uyku', shelf: 'intro', distance: 0.55,
    breath: { beats: 1, level: -4, decay: 3, low: 170, high: 3200, amount: 0.95, curve: 1.6 },
    colour: { heat: 0.3, far: 1250, near: 5200, low: 55, wear: 0.2, drift: 0.5, grain: 0.2, bits: 11 },
    motion: { slow: { cycle: 4 }, bend: 0.32, chorus: 0.3, chorusRate: 0.3 },
    trace: { echo: { note: 3, feedback: 0.35, bounce: 0.7, high: 1700, wobble: 0.3, tape: 1 }, room: { kind: 1, size: 1, decay: 3.8, damping: 0.55, high: 6000 }, echoGain: 0.32, roomGain: 0.8, duck: 4, low: 190 },
    takes: [
      { colour: { far: 1900 }, motion: { slow: { cycle: 4, pitch: 0 } } },
      { motion: { slow: { cycle: 8 }, swing: 0.4, swingBeats: 1 } },
      { colour: { far: 1900, heat: 0.45 }, motion: { slow: { cycle: 4, rate: 0.25 } }, trace: { roomGain: 1.1 } },
    ],
  },
  {
    id: 'frost', name: 'Ayaz', shelf: 'intro', distance: 0.7,
    breath: { beats: 0.75, level: -4, decay: 3.5, low: 1100, shimmer: 0.6, amount: 0.95, curve: 1.4 },
    colour: { heat: 0.03, far: 11500, near: 15000, low: 420, dry: -8, soft: 0.1 },
    motion: { bend: 0.05, flutter: 0.02, octave: { semitones: 12, level: 1, dry: 0.45, low: 700 }, chorus: 0.25, chorusRate: 0.9 },
    trace: { echo: { note: 8, feedback: 0.7, bounce: 1, high: 11000, diffusion: 0.2 }, room: { kind: 1, size: 1, decay: 8, damping: 0.02, width: 1, shimmer: 0.6, high: 17000, preDelay: 0.02 }, echoGain: 0.9, roomGain: 2.4, duck: 2, low: 520 },
    takes: [
      { trace: { echo: { note: 1, feedback: 0.8 }, echoGain: 0.75, roomGain: 1 } },
      { colour: { low: 180 }, motion: { octave: { level: 0.35, dry: 0.95 } } },
      { motion: { slow: { cycle: 4 }, octave: { semitones: 12, level: 1, dry: 0.5, low: 300 } } },
    ],
  },
  {
    id: 'cellar', name: 'Rutubet', shelf: 'intro', distance: 0.6,
    breath: { beats: 0.5, level: -5, decay: 1.1, low: 350, high: 3000, amount: 0.85 },
    colour: { heat: 0.7, far: 2400, near: 4200, low: 110, dry: -5, grain: 0.45, bits: 8, hold: 2, wear: 0.7, dust: 0.75, drops: 1, filter: 2, resonance: 0.45, drift: 1.6 },
    motion: { bend: 0.95, flutter: 0.62 },
    trace: { echo: { note: 6, feedback: 0.4, bounce: 0.3, high: 1500, wobble: 0.9, heat: 0.7, tape: 1 }, room: { kind: 3, size: 0.8, decay: 2.8, damping: 0.45, high: 4500, width: 0.8 }, echoGain: 0.5, roomGain: 1.5, duck: 4, low: 300 },
    takes: [
      { colour: { low: 90, drops: 0.5 }, motion: { slow: { cycle: 4 } } },
      { colour: { dust: 0.95, heat: 0.45, bits: 9 }, motion: { bend: 0.6 } },
      { colour: { bits: 5, hold: 4, drops: 0.4 }, motion: { swing: 0.7, swingBeats: 0.5 } },
    ],
  },
];

const merge = (a, b) => {
  if (!b) return a;
  const out = { ...a };
  for (const key in b) out[key] = b[key] && typeof b[key] === 'object' ? merge(a?.[key] || {}, b[key]) : b[key];
  return out;
};

export const SOUNDS = RECIPES.map(({ takes, breath, colour, motion, trace, ...sound }) => {
  const first = { breath, colour, motion, trace };
  return { ...sound, takes: [first, ...takes.map((take) => merge(first, take))] };
});
export const soundOf = (id) => SOUNDS.find((sound) => sound.id === id);
export const DEFAULT_SOUND = 'street';

/** What is left of a part that is switched off. Breath and trace only lose their level. */
const PLAIN = {
  colour: { heat: 0, far: 15000, near: 16000, grain: 0, dust: 0, wear: 0, soft: 0, drops: 0, narrow: 0, dry: 0, filter: 0, resonance: 0.1 },
  motion: { bend: 0, flutter: 0, chorus: 0, phaser: 0, swing: 0, pan: 0, octave: null, slow: null },
};

/** A window on every setting a project can hold. Unknown sounds and values of a later version fall back, and are left as they are. */
export const DEFAULTS = { version: VERSION, sound: DEFAULT_SOUND, mine: {}, air: true, wiped: {}, wet: 1 };

const bag = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const within = (value, low, high, fallback) => (Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback);

/** Only numbers and known switches may reach the engines: a project can come from anywhere. */
function clean(edits) {
  const out = {};
  for (const [key, value] of Object.entries(bag(edits))) {
    if (value === null || Number.isFinite(value) || typeof value === 'boolean') out[key] = value;
    else if (value && typeof value === 'object' && !Array.isArray(value)) out[key] = clean(value);
  }
  return out;
}

export function resolve(settings) {
  const s = bag(settings);
  const sound = soundOf(s.sound) || soundOf(DEFAULT_SOUND);
  const mine = bag(bag(s.mine)[sound.id]);
  const take = Math.round(within(mine.take, 0, sound.takes.length - 1, 0));
  const off = bag(mine.off);
  const edits = clean(mine.edits);
  let recipe = merge(sound.takes[take], edits);
  for (const part of ['colour', 'motion']) if (off[part]) recipe = { ...recipe, [part]: merge(recipe[part], PLAIN[part]) };
  return {
    id: sound.id, take, recipe, off: { breath: Boolean(off.breath), trace: Boolean(off.trace) },
    distance: within(mine.distance, 0, 1, sound.distance), home: sound.distance, air: s.air !== false, wet: within(s.wet, 0, 1, 1),
    // Everything that changes the layers themselves; levels and distance do not
    key: `${sound.id}|${take}|${Object.keys(edits).length || off.colour || off.motion ? JSON.stringify([edits, off.colour, off.motion]) : ''}`,
  };
}

/** `settings` with a difference for the sound that is on. `null` as a value forgets it. */
export function withMine(settings, change) {
  const id = resolve(settings).id;
  const mine = { ...bag(bag(settings.mine)[id]), ...change };
  for (const key of Object.keys(mine)) if (mine[key] === null || mine[key] === undefined) delete mine[key];
  return { mine: { ...bag(settings.mine), [id]: mine } };
}
export const addEdit = (settings, edit) => withMine(settings, { edits: merge(bag(bag(bag(settings.mine)[resolve(settings).id]).edits), edit) });

const NOTES = [0.125, 0.25, 0.5, 1, 2, 4, 0.75, 1.5, 1 / 3, 2 / 3]; // beats of an echo, as in modern-delay-processor.js

/** Seconds until a sound has died away after the last note. */
export function tailOf(settings, bpm) {
  const { recipe, off } = resolve(settings), { echo, room, echoGain = 0.5, roomGain = 0.6 } = recipe.trace;
  if (off.trace) return 0.5;
  const step = echo && echoGain ? (NOTES[echo.note] * 60) / bpm : 0, repeats = echo?.feedback > 0 ? 1 + Math.ceil(-2.5 / Math.log10(Math.min(0.95, echo.feedback))) : 1;
  return Math.min(16, Math.max(1.5, step * repeats + (room && roomGain ? room.decay : 0) + 0.8));
}
