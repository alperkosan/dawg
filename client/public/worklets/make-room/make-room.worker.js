import * as tasks from './work.js';

const buffers = (value, found = new Set()) => {
  if (ArrayBuffer.isView(value)) found.add(value.buffer);
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => buffers(v, found));
  return found;
};

globalThis.onmessage = ({ data: { no, task, data } }) => {
  try {
    const result = tasks[task](data);
    // What the worker keeps for later is copied, not given away
    globalThis.postMessage({ no, result }, task === 'measure' ? [...buffers(result?.lines)] : []);
  } catch (error) {
    globalThis.postMessage({ no, error: String(error?.stack || error) });
  }
};
