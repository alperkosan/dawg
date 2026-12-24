/**
 * Keeps the published audio equal to the saved project: after a save it renders the
 * song again and sends it. One render at a time, and only the newest save is sent.
 *
 * @param {object} deps
 * @param {() => Promise} deps.whenStopped Resolves when no music plays
 * @param {() => Promise<{file: Blob, duration: number}>} deps.render
 * @param {(projectId: string, audio: object) => Promise} deps.upload
 * @param {(state: 'updating'|'done'|'failed', error?: Error) => void} deps.onState
 */
export function createPreviewUpdater({ whenStopped, render, upload, onState }) {
  let newest = 0;
  let work = Promise.resolve();

  const update = async (projectId, save) => {
    const outdated = () => save !== newest;
    try {
      await whenStopped();
      if (outdated()) return;
      onState('updating');
      const audio = await render();
      if (outdated()) return;
      await upload(projectId, audio);
      if (!outdated()) onState('done');
    } catch (error) {
      if (!outdated()) onState('failed', error);
    }
  };

  return {
    request(projectId) {
      const save = ++newest;
      work = work.then(() => update(projectId, save));
    },
    /** The project is being closed: what is still running belongs to it and is dropped. */
    cancel() {
      newest++;
    },
  };
}
