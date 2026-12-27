/** Listens to recordings for the Transient: { no, task: 'levels', data: { sounds: [{ x: [sides], rate, gain, decay }] } } */
import { levelsOf } from './levels.js';

self.onmessage = ({ data: { no, data } }) => {
  try { self.postMessage({ no, result: data.sounds.map(({ x, rate, gain, decay }) => levelsOf(x, rate, { gain, decay })) }); } catch (error) { self.postMessage({ no, error: String(error?.message || error) }); }
};
