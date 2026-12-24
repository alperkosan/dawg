/**
 * Saves reach the server one after another, so an older one can never land on a newer
 * one, and whoever reads a project from the server can wait until they have arrived.
 */
let queue = Promise.resolve();
let saveUnsavedWork = null;

export function enqueueSave(send) {
  const save = queue.then(send);
  queue = save.catch(() => {});
  return save;
}

/** The open studio says how its unsaved work is saved; null when it closes. */
export function setUnsavedWork(save) {
  saveUnsavedWork = save;
}

/** Saves what the studio still holds and waits for every save to arrive. */
export function savesDone() {
  saveUnsavedWork?.();
  return queue;
}
