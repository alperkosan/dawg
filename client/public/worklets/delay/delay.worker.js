import { measure, wave } from './measure.js';

globalThis.onmessage = ({ data: { no, task, data } }) => {
  try { globalThis.postMessage({ no, result: task === 'wave' ? wave(data) : measure(data) }); }
  catch (error) { globalThis.postMessage({ no, error: String(error?.stack || error) }); }
};
