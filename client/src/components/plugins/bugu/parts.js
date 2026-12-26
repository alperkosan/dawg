/** The sliders behind "İçeri gir": [key, min, max, read, write, word]. `word` returns a key of the locale store, or a finished text. */
const some = (v) => (v < 0.04 ? 'none' : v < 0.25 ? 'little' : v < 0.55 ? 'medium' : v < 0.8 ? 'much' : 'full');
const beatWord = (v) => (v < 0.3 ? 'quarter' : v < 0.45 ? 'short' : v < 0.58 ? 'half' : v < 0.85 ? 'long' : v < 1.2 ? 'beat' : 'longest');
const SPEEDS = [{ cycle: 4, rate: 0.25 }, { cycle: 4, rate: 0.5 }, null];

export const PARTS = [
  ['breath', [
    ['length', 0.2, 1.5, (r) => r.breath.beats, (v) => ({ breath: { beats: v } }), beatWord],
    ['power', 0, 1.3, (r) => r.breath.amount ?? 0.8, (v) => ({ breath: { amount: v } }), (v) => some(v / 1.3)],
    ['often', 0, 2, (r) => 3 - Math.min(3, r.breath.every ?? 1), (v) => ({ breath: { every: 3 - Math.round(v) } }), (v) => ['every3', 'every2', 'every1'][Math.round(v)]],
  ]],
  ['colour', [
    ['top', 0, 1, (r) => Math.log(r.colour.far / 350) / Math.log(40), (v) => ({ colour: { far: Math.round(350 * 40 ** v), near: Math.round(Math.min(16000, 900 * 18 ** v)) } }), (v) => (v < 0.25 ? 'muffled' : v < 0.5 ? 'dim' : v < 0.78 ? 'open' : 'bright')],
    ['heat', 0, 1, (r) => r.colour.heat, (v) => ({ colour: { heat: v } }), some],
    ['dirt', 0, 1, (r) => r.colour.grain || 0, (v) => ({ colour: { grain: v, bits: Math.round(12 - 6 * v), hold: 1.5 + 3 * v, dust: v * 0.6 } }), some],
  ]],
  ['motion', [
    ['bend', 0, 1, (r) => r.motion.bend, (v) => ({ motion: { bend: v } }), some],
    ['swing', 0, 1, (r) => r.motion.swing || 0, (v) => ({ motion: { swing: v } }), some],
    ['speed', 0, 2, (r) => (r.motion.slow ? ((r.motion.slow.rate ?? 0.5) < 0.4 ? 0 : 1) : 2), (v) => ({ motion: { slow: SPEEDS[Math.round(v)] } }), (v) => ['quarterSpeed', 'halfSpeed', 'fullSpeed'][Math.round(v)]],
  ]],
  ['trace', [
    ['echo', 0, 2.4, (r) => r.trace.echoGain ?? 0.5, (v) => ({ trace: { echoGain: v } }), (v) => some(v / 2.4)],
    ['room', 0, 2.6, (r) => r.trace.roomGain ?? 0.6, (v) => ({ trace: { roomGain: v } }), (v) => some(v / 2.6)],
    ['air', 0, 2, (r) => r.trace.air ?? 1, (v) => ({ trace: { air: v } }), (v) => (v < 0.05 ? 'none' : v < 0.7 ? 'little' : v < 1.4 ? 'right' : 'much')],
    ['stay', 0, 1, (r) => Math.log((r.trace.room?.decay ?? 1) / 0.4) / Math.log(22), (v) => ({ trace: { room: { decay: +(0.4 * 22 ** v).toFixed(2) } } }), (v, t) => t('bugu.seconds', { n: new Intl.NumberFormat(document.documentElement.lang || 'tr', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(0.4 * 22 ** v) })],
  ]],
];
/** `null` for an engine has to survive in the settings: it says "none of this". */
export const wordOf = (word, value, t) => { const w = word(value, t); return /^[a-z]\w*$/i.test(w) ? t(`bugu.w.${w}`) : w; };
