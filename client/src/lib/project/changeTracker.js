import { ProjectSerializer } from './ProjectSerializer.js';

/** Opening the piano roll gives every channel empty lanes to draw in. */
function drawnAutomation(automation = {}) {
  return Object.entries(automation)
    .map(([instrumentId, lanes]) => [instrumentId, lanes.filter((lane) => lane.ccData?.events?.length)])
    .filter(([, lanes]) => lanes.length);
}

/**
 * Everything a save would store, without the time of the save, what is merely selected or open
 * and the scale, which is the user's own setting for the piano roll.
 */
export function projectFingerprint() {
  const { metadata, workspace: _selection, active_pattern_id: _open, patterns, ...content } = ProjectSerializer.serializeCurrentState();
  const { created_at: _created, updated_at: _updated, scale: _scale, ...settings } = metadata;
  return JSON.stringify([
    settings,
    patterns.map(({ automation, ...pattern }) => [pattern, drawnAutomation(automation)]),
    content,
  ]);
}

/**
 * Knows whether the open project differs from the saved one. Compares contents instead
 * of listening to the stores, so notes, effects, automation and scales all count, and
 * undoing a change counts as no change.
 *
 * The studio itself tidies a project up after loading it. Only what happens after the
 * user's first action is a change, or looking at a project would already save it.
 *
 * @param {() => string} read The contents as they are now
 */
export function createChangeTracker(read) {
  let session = 0;
  let open = false;
  let touched = false;
  let saved = null;

  return {
    /** A project is completely loaded. */
    open({ unsaved = false } = {}) {
      session++;
      open = true;
      touched = unsaved;
      saved = null;
    },
    /** The stores are being emptied or filled: what they hold now must not be saved. */
    close() {
      session++;
      open = false;
    },
    isOpen: () => open,
    session: () => session,
    /** Call before the user's action takes effect. */
    userActs() {
      if (!open || touched) return;
      touched = true;
      saved = read();
    },
    changed: () => open && touched && read() !== saved,
    /** @param {number} ofSession A save may arrive after its project was closed */
    markSaved(ofSession, contents) {
      if (ofSession !== session) return;
      touched = true;
      saved = contents;
    },
  };
}
