/** Drums as numbers, and a renderer that plays the notes it is given with them: enough for the engine to find and to measure */
import { Channel } from '../../public/worklets/transient/measure.js';
import { levelsOf } from '../../public/worklets/transient/levels.js';

const RATE = 44100, { exp, PI, sin } = Math;
let seed = 1;
const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741824 - 1; };
const made = (seconds, f) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => f(i / RATE));
export const DRUMS = {
  kick: made(0.6, (t) => 0.5 * sin(2 * PI * (50 * t + 5 * (1 - exp(-t * 30)))) * exp(-t * 14)),
  snare: made(0.5, (t) => 0.35 * noise() * exp(-t * 22)),
  hat: (() => { let last = 0; return made(0.1, (t) => { const n = noise(), y = n - last; last = n; return 0.08 * y * exp(-t * 60); }); })(),
  pad: made(8, (t) => 0.2 * Math.min(1, t / 1.5) * (sin(2 * PI * 220 * t) + sin(2 * PI * 277 * t))),
};
/** What `renderClipsToAudio` gives back for clips of patterns at a steady tempo */
export function play(clips, { patterns = {}, instruments = {}, bpm = 120, rangeStartBeats = 0, rangeEndBeats }) {
  const from = Math.min(rangeStartBeats, ...clips.map((c) => c.startTime)), x = new Float32Array(Math.ceil(((rangeEndBeats - from) * 60 / bpm) * RATE)), of = Array.isArray(instruments) ? Object.fromEntries(instruments.map((i) => [i.id, i])) : instruments;
  for (const clip of clips) for (const [id, notes] of Object.entries(patterns[clip.patternId]?.data || {})) for (const note of notes) {
    const beat = clip.startTime + (note.time - (clip.patternOffset || 0)) / 4, drum = DRUMS[of[id]?.name?.toLowerCase()];
    if (!drum || beat < clip.startTime - 1e-6 || beat >= clip.startTime + clip.duration) continue;
    const at = Math.round(((beat - from) * 60 / bpm) * RATE);
    for (let i = 0; i < drum.length && at + i < x.length; i++) x[at + i] += drum[i] * (note.velocity / 127);
  }
  return { audioBuffer: { numberOfChannels: 1, length: x.length, getChannelData: () => x }, rangeStartBeats: from };
}
/** The worker of the Transient, without a worker */
export function inPlace() {
  const channels = new Map();
  return async (task, { id, ...data }) => {
    const channel = channels.get(id);
    if (task === 'levels') return data.sounds.map(({ x, rate, gain, decay }) => levelsOf(x, rate, { gain, decay }));
    if (task === 'open') { const made_ = new Channel(data), who = [...made_.groups.keys()]; channels.set(id, made_); return { loudness: made_.loudness, peak: made_.peak, who, facts: Object.fromEntries(who.map((w) => [w, made_.facts(w)])), outline: made_.outline(20) }; }
    if (task === 'stem') return channel.stem(data.index, data.x);
    if (task === 'among') return channel.among(data.x, data.volume, data.alone);
    if (task === 'close') { channels.delete(id); return null; }
    if (task === 'curve') return data.list.map(([key, value]) => { const set = { ...data.own, [key]: value }, { hard, ends } = channel.look({ engine: 1, top: data.top, ...(channel.apart ? { sounds: { [data.who]: set } } : set) }, data.who).all[data.who]; return [key, value, hard, ends]; });
    return task === 'picture' ? channel.picture(data.who, data.settings, data.before, data.after, data.columns) : channel[task](data.settings);
  };
}
