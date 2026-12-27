/** Listens for the Transient, away from the studio: { no, task, data } -> { no, result | error } */
import { levelsOf } from './levels.js';
import { Channel } from './measure.js';

const channels = new Map();
const of = ({ id }) => channels.get(id);
const tasks = {
  levels: ({ sounds }) => sounds.map(({ x, rate, gain, decay }) => levelsOf(x, rate, { gain, decay })),
  open({ id, ...data }) {
    const channel = new Channel(data);
    channels.set(id, channel);
    return { loudness: channel.loudness, peak: channel.peak, who: [...channel.groups.keys()], facts: Object.fromEntries([...channel.groups.keys()].map((who) => [who, channel.facts(who)])), outline: channel.outline(900) };
  },
  stem: (data) => of(data).stem(data.index, data.x),
  among: (data) => of(data).among(data.x, data.volume, data.alone),
  look: (data) => of(data).look(data.settings),
  hold: (data) => of(data).hold(data.settings),
  /** How one sound answers to one setting after the other. `own`: what else it is set to */
  curve: ({ who, top, list, own, ...data }) => list.map(([key, value]) => { const channel = of(data), set = { ...own, [key]: value }, { hard, ends } = channel.look({ engine: 1, top, ...(channel.apart ? { sounds: { [who]: set } } : set) }, who).all[who]; return [key, value, hard, ends]; }),
  picture: (data) => of(data).picture(data.who, data.settings, data.before, data.after, data.columns),
  close: ({ id }) => { channels.delete(id); },
};

globalThis.onmessage = ({ data: { no, task, data } }) => {
  try { globalThis.postMessage({ no, result: tasks[task](data) }); } catch (error) { globalThis.postMessage({ no, error: String(error?.stack || error) }); }
};
