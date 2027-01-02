// A request can be dropped although the site and the network are fine: Chrome lets go of what is on its way when it
// sets up an extension (in a new profile some five seconds after the start, just when the studio loads its sounds), and
// a computer changes from one network to another. Such a moment is over at once, so waiting briefly is enough.
const WAITS = [250, 1000];

const until = (signal, start) => new Promise((resolve, reject) => {
  signal?.throwIfAborted();
  const gone = () => { stop(); reject(signal.reason); };
  const stop = start(() => { signal?.removeEventListener('abort', gone); resolve(); });
  signal?.addEventListener('abort', gone, { once: true });
});
const pause = (ms, signal) => until(signal, (done) => {
  const timer = setTimeout(done, ms);
  return () => clearTimeout(timer);
});
const backOnline = (signal) => until(signal, (done) => {
  window.addEventListener('online', done, { once: true });
  return () => window.removeEventListener('online', done);
});

/**
 * Does the whole of `load` again if its request was dropped: a few times, or once the connection is back.
 * What the server answered, a broken file and a cancelled request are final.
 * @template T
 * @param {() => Promise<T>} load everything up to the body of the answer; it may run several times
 * @param {AbortSignal} [signal] ends the waiting too
 * @returns {Promise<T>}
 */
export async function throughDrops(load, signal) {
  for (let tries = 0; ;) {
    try {
      return await load();
    } catch (error) {
      signal?.throwIfAborted();
      if (error?.name !== 'TypeError') throw error; // fetch and the reading of a body reject with nothing else
      if (navigator.onLine === false) await backOnline(signal);
      else if (tries < WAITS.length) await pause(WAITS[tries++], signal);
      else throw error;
    }
  }
}

const LIMIT_WAIT = 5000, LIMIT_WINDOW = 70_000; // the server counts requests by the minute

/** Waits for the next minute when there were too many requests in this one, as a large pack can make. */
export async function throughLimit(load, signal) {
  for (let waited = 0; ; waited += LIMIT_WAIT) {
    try {
      return await load();
    } catch (error) {
      if (error?.status !== 429 || waited >= LIMIT_WINDOW) throw error;
      await pause(LIMIT_WAIT, signal);
    }
  }
}
