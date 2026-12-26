/** One worker for work that takes more than a moment. It starts with the first job. `run(task, data)`, see the worker's file. */
export function openWorkshop(url) {
  const open = new Map();
  let worker = null;
  let no = 0;

  function start() {
    worker = new Worker(url, { type: 'module' });
    worker.onmessage = ({ data }) => {
      const job = open.get(data.no);
      open.delete(data.no);
      if (data.error) job?.reject(new Error(data.error)); else job?.resolve(data.result);
    };
    worker.onerror = worker.onmessageerror = (event) => stop(event?.message || `${url} failed`);
  }

  function stop(why = 'closed') {
    worker?.terminate();
    worker = null; // the next job starts a new one
    for (const job of open.values()) job.reject(new Error(why));
    open.clear();
  }

  return {
    run(task, data) {
      if (typeof Worker === 'undefined') return Promise.reject(new Error('No worker here'));
      if (!worker) start();
      return new Promise((resolve, reject) => {
        open.set(++no, { resolve, reject });
        worker.postMessage({ no, task, data });
      });
    },
    stop,
    get running() { return Boolean(worker); },
    get waiting() { return open.size; },
  };
}
