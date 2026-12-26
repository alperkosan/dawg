/** Work that takes more than a moment goes to one worker, shared by every Buğu. */
const open = new Map();
let worker = null;
let no = 0;

function start() {
  worker = new Worker('/worklets/bugu/bugu.worker.js', { type: 'module' });
  worker.onmessage = ({ data }) => {
    const job = open.get(data.no);
    open.delete(data.no);
    if (data.error) job?.reject(new Error(data.error)); else job?.resolve(data.result);
  };
  worker.onerror = worker.onmessageerror = (event) => {
    worker?.terminate();
    worker = null; // the next job starts a new one
    for (const job of open.values()) job.reject(new Error(event?.message || 'Buğu worker failed'));
    open.clear();
  };
}

export const workshop = {
  /** `task`: fit, swells or place, see public/worklets/bugu/work.js */
  run(task, data) {
    if (typeof Worker === 'undefined') return Promise.reject(new Error('No worker here'));
    if (!worker) start();
    return new Promise((resolve, reject) => {
      open.set(++no, { resolve, reject });
      worker.postMessage({ no, task, data });
    });
  },
};

const airs = new Map();
/** The air of a place, made once per sample rate. */
export function airOf(id, rate) {
  const key = `${id}|${rate}`;
  if (!airs.has(key)) {
    const making = workshop.run('place', { id, rate });
    airs.set(key, making);
    making.catch(() => airs.delete(key));
    while (airs.size > 4) airs.delete(airs.keys().next().value);
  }
  return airs.get(key);
}
