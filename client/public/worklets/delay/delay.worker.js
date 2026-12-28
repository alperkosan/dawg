import { measure, peakOf, room, wave } from './measure.js';

globalThis.onmessage = ({ data: { no, task, data } }) => {
  try { globalThis.postMessage({ no, result: ({ wave, measure, room, peak: peakOf })[task](data) }); }
  catch (error) { globalThis.postMessage({ no, error: String(error?.stack || error) }); }
};
