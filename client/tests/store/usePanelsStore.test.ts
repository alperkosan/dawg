import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/config/panelDefinitions', () => {
  const def = (title, x) => ({ title, initialPos: { x, y: x }, initialSize: { width: 600, height: 400 } });
  return { panelDefinitions: { 'channel-rack': def('Rack', 0), mixer: def('Mixer', 100), 'arrangement-v2': def('Arrangement', 200), 'piano-roll': def('Piano Roll', 300) } };
});

const { usePanelsStore } = await import('@/store/usePanelsStore');
const { activePanel, fitToWorkspace, isPanelVisible, panelLayer } = await import('@/lib/utils/windowManager');
const initial = usePanelsStore.getState();
const s = () => usePanelsStore.getState() as any;
const visible = () => Object.keys(s().panels).filter((id) => isPanelVisible(s(), id)).sort();
const eq = { id: 'e1', type: 'Compressor' };
const plugin = 'effect-e1';

describe('window management', () => {
  beforeEach(() => {
    usePanelsStore.setState({ ...initial, workspace: { width: 1400, height: 800 } } as any, true);
  });

  it('shows windows opened after going full screen above it, and keeps them there when the floor is clicked', () => {
    s().openPanel('arrangement-v2');
    s().handleMaximize('arrangement-v2');
    expect(visible()).toEqual(['arrangement-v2']);
    s().togglePluginPanel(eq, { id: 't1', name: 'Kick' });
    s().openPanel('mixer');
    expect(visible()).toEqual(['arrangement-v2', plugin, 'mixer']);
    s().bringPanelToFront('arrangement-v2');
    expect(activePanel(s())).toBe('arrangement-v2');
    expect(panelLayer(s(), plugin)).toBeGreaterThan(panelLayer(s(), 'arrangement-v2'));
  });

  it('brings a window waiting behind full screen forward instead of closing it, then closes it', () => {
    s().openPanel('arrangement-v2');
    s().handleMaximize('arrangement-v2');
    s().togglePanel('channel-rack');
    expect(visible()).toEqual(['arrangement-v2', 'channel-rack']);
    s().togglePanel('channel-rack');
    expect(visible()).toEqual(['arrangement-v2']);
  });

  it.each(['handleMaximize', 'closePanel', 'handleMinimize'])('%s on the full-screen window brings the others back', (leave) => {
    s().openPanel('mixer');
    s().handleMaximize('mixer');
    s()[leave]('mixer');
    expect(s().fullscreenPanel).toBeNull();
    expect(visible()).toContain('channel-rack');
  });

  it('returns a minimized full-screen window to full screen', () => {
    s().openPanel('mixer');
    s().handleMaximize('mixer');
    s().handleMinimize('mixer', 'Mixer');
    expect(s().minimizedPanels.map((p) => p.id)).toEqual(['mixer']);
    s().handleRestore('mixer');
    expect(s().fullscreenPanel).toBe('mixer');
    expect(s().minimizedPanels).toEqual([]);
  });

  it('goes back to the earlier full-screen window', () => {
    s().openPanel('arrangement-v2');
    s().handleMaximize('arrangement-v2');
    s().togglePluginPanel(eq, { id: 't1' });
    s().handleMaximize(plugin);
    expect(visible()).toEqual([plugin]);
    s().handleMaximize(plugin);
    expect(s().fullscreenPanel).toBe('arrangement-v2');
    expect(visible()).toEqual(['arrangement-v2', plugin]);
  });

  it('raises a covered window before closing it', () => {
    s().openPanel('mixer'); // overlaps the rack
    s().togglePanel('channel-rack');
    expect(activePanel(s())).toBe('channel-rack');
    expect(visible()).toContain('channel-rack');
    s().togglePanel('channel-rack');
    expect(visible()).not.toContain('channel-rack');
  });

  it('reopens where it was left and never exactly on another window', () => {
    s().openPanel('mixer');
    s().updatePanelState('mixer', { position: { x: 333, y: 222 } });
    s().closePanel('mixer');
    s().openPanel('mixer');
    expect(s().panels.mixer.position).toEqual({ x: 333, y: 222 });
    s().togglePluginPanel(eq, { id: 't1' });
    s().togglePluginPanel({ ...eq, id: 'e2' }, { id: 't1' });
    expect(s().panels['effect-e2'].position).not.toEqual(s().panels[plugin].position);
  });

  it('keeps windows inside a smaller workspace', () => {
    expect(fitToWorkspace({ x: 900, y: 700 }, { width: 1200, height: 750 }, { width: 1000, height: 600 }))
      .toEqual({ position: { x: 0, y: 0 }, size: { width: 1000, height: 600 } });
  });
});
