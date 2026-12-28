import { measure, peakOf, wave } from './measure.js';

globalThis.onmessage = ({ data: { no, task, data } }) => {
  try { globalThis.postMessage({ no, result: ({ wave, measure, peak: peakOf })[task](data) }); }
  catch (error) { globalThis.postMessage({ no, error: String(error?.stack || error) }); }
};
