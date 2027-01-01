/**
 * Mute and solo buttons for many at once, with the keys of FL Studio: Ctrl (Cmd) + click is "only this one", and once more is
 * "as before"; Ctrl + right click is "all". Every M and S of the studio takes its clicks from here.
 */
const isMac = () => /mac/i.test(navigator.platform || '');

/** What to hold, as it is written on the keyboard. */
export const bulkKey = () => (isMac() ? 'Cmd' : 'Ctrl');

/**
 * @param {{ toggle: (e) => void, only?: () => void, all: () => void, menu?: (e) => void }} acts
 *   `menu`: a right click without a key, if the button has something for it. Else it goes on to what is around the button.
 */
export function bulkSwitch({ toggle, only = null, all, menu = null }) {
  return {
    onClick: (e) => {
      e.stopPropagation();
      if (only && (e.ctrlKey || e.metaKey)) only(); else toggle(e);
    },
    onContextMenu: (e) => {
      const held = e.ctrlKey || e.metaKey;
      if (!held && !menu) return;
      e.preventDefault();
      e.stopPropagation();
      if (!held) menu(e);
      else if (isMac() && !e.metaKey) only?.(); // there Ctrl + click arrives as a right click, and no click follows
      else all();
    },
  };
}
