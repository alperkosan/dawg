import { fit, place, swells } from './work.js';

const TASKS = { fit, place, swells };
const buffers = (value, found = new Set()) => {
  if (ArrayBuffer.isView(value)) found.add(value.buffer);
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => buffers(v, found));
  return found;
};

globalThis.onmessage = ({ data: { no, task, data } }) => {
  try {
    const result = TASKS[task](data);
    globalThis.postMessage({ no, result }, [...buffers(result)]);
  } catch (error) {
    globalThis.postMessage({ no, error: String(error?.message || error) });
  }
};
