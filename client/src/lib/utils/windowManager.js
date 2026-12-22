const STEP = 28;
const PLUGIN_SIZE = { width: 880, height: 500 };

const isShown = (state, panel) => Boolean(panel?.isOpen && !panel.isMinimized && !state.behindFullscreen.includes(panel.id));
const sizeOf = (panel) => panel.size || PLUGIN_SIZE;

/** On screen: open, not minimized and not set aside behind a full-screen window. */
export const isPanelVisible = (state, panelId) => isShown(state, state.panels?.[panelId]);

/** Drawing order. A full-screen window is the floor: everything raised after it floats above, even when the floor is clicked. */
export const panelLayer = (state, panelId) => (state.fullscreenPanel === panelId ? 0 : 1 + state.panelStack.indexOf(panelId));

/** The visible window the user touched last. */
export const activePanel = (state) => state.panelStack.findLast((id) => isPanelVisible(state, id)) ?? null;

/** Another window lies over this one, or it is set aside. */
export const isPanelCovered = (state, panelId) => {
  const panel = state.panels[panelId];
  if (!isShown(state, panel)) return true;
  const full = state.fullscreenPanel;
  const box = (p) => ({ ...p.position, ...sizeOf(p) });
  const a = box(panel);
  return Object.values(state.panels).some((other) => {
    if (other.id === panelId || !isShown(state, other) || panelLayer(state, other.id) < panelLayer(state, panelId)) return false;
    if (panelId === full) return false; // the floor is still there around whatever floats on it
    const b = box(other);
    return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  });
};

/** Middle of the workspace, for windows that have no place of their own yet. */
export const centered = (workspace, size = PLUGIN_SIZE) => ({
  x: Math.max(0, Math.round((workspace.width - size.width) / 2)),
  y: Math.max(0, Math.round((workspace.height - size.height) / 2.6)),
});

/** `start`, stepped aside until it no longer sits exactly on another visible window. */
export const freePosition = (state, panelId, start) => {
  const taken = Object.values(state.panels).filter((p) => p.id !== panelId && isShown(state, p)).map((p) => p.position);
  let { x, y } = start;
  for (let i = 0; i < 12 && taken.some((p) => Math.abs(p.x - x) < 12 && Math.abs(p.y - y) < 12); i++) {
    x += STEP;
    y += STEP;
  }
  return { x, y };
};

/** Position and size as shown: always inside the workspace. The stored values stay, so a larger browser window brings them back. */
export const fitToWorkspace = (position, size, workspace) => {
  if (!workspace?.width || typeof size.width !== 'number' || typeof size.height !== 'number') return { position, size };
  const width = Math.min(size.width, workspace.width);
  const height = Math.min(size.height, workspace.height);
  return {
    size: { width, height },
    position: {
      x: Math.max(0, Math.min(position.x, workspace.width - width)),
      y: Math.max(0, Math.min(position.y, workspace.height - height)),
    },
  };
};
