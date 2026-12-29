import { useLayoutEffect, useRef } from 'react';
import { fitToWorkspace } from '@/lib/utils/windowManager';

// The wire format deliberately has no titles, file names, settings, plugin IDs or DOM selectors.
export const SHARED_PANELS = ['arrangement-v2', 'channel-rack', 'mixer', 'piano-roll', 'instrument-editor'];
const gridIds = ['arrangement-v2', 'piano-roll'];
const editors = new Map();
const round = n => Math.round(n * 10000) / 10000;
const unit = n => Number.isFinite(n) && n >= 0 && n <= 1;
const isId = id => typeof id === 'string' && id.length > 0 && id.length <= 160;
const wireId = value => isId(value) ? value : null;
const ids = list => Array.isArray(list) ? list.slice(0, 64).filter(isId) : [];
const same = (a, b) => a.length === b.length && a.every((id, i) => b[i] === id);
const inRange = n => Number.isFinite(n) && n >= 0 && n <= 1e6;

// The editors own their viewport and note selection. A closed editor has no endpoint.
export function useSessionGrid(panel, grid) {
  const local = useRef(null);
  useLayoutEffect(() => {
    local.current = grid;
  });
  useLayoutEffect(() => {
    editors.set(panel, local);
    return () => editors.delete(panel);
  }, [panel]);
}

function gridMetrics(panel) {
  const grid = editors.get(panel)?.current;
  const node = grid?.surface.current;
  if (!node) return null;
  const { engine: { dimensions, viewport }, left = 0, top = 0 } = grid;
  const dx = dimensions.stepWidth ?? dimensions.pixelsPerBeat;
  const dy = dimensions.keyHeight ?? dimensions.trackHeight;
  const width = node.clientWidth - left;
  const height = node.clientHeight - top;
  if (!(width > 0 && height > 0 && dx > 0 && dy > 0 && viewport.width && viewport.height)) return null;
  return { grid, node, viewport, width, height, left, top, dx, dy };
}

function visibleRange({ viewport, width, height, dx, dy }) {
  return {
    x: round(viewport.scrollX / dx), y: round(viewport.scrollY / dy),
    w: round(width / dx), h: round(height / dy),
  };
}

function readRange(panel) {
  const metrics = gridMetrics(panel);
  if (!metrics) return undefined;
  const { selection } = metrics.grid;
  return { ...visibleRange(metrics), ...(selection && { notes: ids([...selection]) }) };
}

// Time is expressed in beats (arrangement) or steps (piano roll). Vertical units are lanes or keys.
export function applyGridRanges(ranges) {
  for (const panel of gridIds) {
    const range = ranges?.[panel];
    if (!range || ![range.x, range.y, range.w, range.h].every(inRange) || range.w < 0.01 || range.h < 0.01) continue;
    const metrics = gridMetrics(panel);
    if (!metrics) continue;
    const { grid, viewport, width, height, dx, dy } = metrics;
    // A resize, playback or a new draft can move the editor without a new packet.
    // Compare the actual musical range, including the precision used on the wire.
    const { dimensions } = grid.engine;
    if (range.w > (dimensions.totalSteps ?? dimensions.totalBeats)
        || range.h > (dimensions.totalKeys ?? dimensions.trackCount)) continue;
    const local = visibleRange(metrics);
    if (local.x !== range.x || local.y !== range.y || local.w !== range.w || local.h !== range.h) {
      grid.engine.eventHandlers.setSharedView({
        zoomX: width / range.w * viewport.zoomX / dx,
        zoomY: height / range.h * viewport.zoomY / dy,
        scrollX: width * range.x / range.w, scrollY: height * range.y / range.h,
      });
    }
    if (grid.selection && Array.isArray(range.notes)) {
      const requested = ids(range.notes);
      if (same(requested, [...grid.selection])) continue;
      const existing = new Set(grid.notes.map(note => note.id));
      const next = requested.filter(id => existing.has(id));
      if (!same(next, [...grid.selection])) grid.select(next);
    }
  }
}

export function readLayout(windows, arrangement, instruments, mixer) {
  const { workspace, panelStack, panels, behindFullscreen, fullscreenPanel } = windows;
  if (!(workspace.width && workspace.height)) return null;
  const order = [...new Set([...SHARED_PANELS.filter(id => !panelStack.includes(id)), ...panelStack])];
  const visible = order.filter(id => SHARED_PANELS.includes(id) && panels[id]?.isOpen && !panels[id].isMinimized);
  return {
    panels: visible.map(id => {
      const { position, size } = fitToWorkspace(panels[id].position, panels[id].size, workspace);
      return {
        id, hidden: behindFullscreen.includes(id) && visible.includes(fullscreenPanel),
        x: round(position.x / workspace.width), y: round(position.y / workspace.height),
        w: round(size.width / workspace.width), h: round(size.height / workspace.height),
      };
    }),
    full: visible.includes(fullscreenPanel) ? fullscreenPanel : null,
    piano: wireId(windows.pianoRollInstrumentId), pianoClip: wireId(windows.pianoRollClipId), instrument: wireId(windows.instrumentEditorId),
    channel: wireId(mixer.activeChannelId), pattern: wireId(arrangement.activePatternId),
    clips: ids(arrangement.selectedClipIds), channels: ids(instruments.selectedChannels),
    ranges: Object.fromEntries(gridIds.filter(id => visible.includes(id)).map(id => [id, readRange(id)])),
  };
}

export function layoutPatch(layout, windows, arrangement, instruments, mixer) {
  const { width, height } = windows.workspace;
  if (!width || !height || !Array.isArray(layout?.panels) || layout.panels.length > SHARED_PANELS.length) return null;
  const order = [];
  const behind = [];
  const panels = { ...windows.panels };
  for (const id of SHARED_PANELS) {
    if (panels[id]) panels[id] = { ...panels[id], isOpen: false, isMinimized: false, wasFullscreen: false };
  }
  for (const p of layout.panels) {
    if (!SHARED_PANELS.includes(p?.id) || !panels[p.id] || order.includes(p.id)
        || ![p.x, p.y, p.w, p.h].every(unit) || !p.w || !p.h) return null;
    order.push(p.id);
    if (p.hidden === true && p.id !== layout.full) behind.push(p.id);
    const size = { width: Math.min(width, Math.max(240, Math.round(width * p.w))),
      height: Math.min(height, Math.max(140, Math.round(height * p.h))) };
    const position = { x: Math.round(width * p.x), y: Math.round(height * p.y) };
    panels[p.id] = { ...panels[p.id], ...fitToWorkspace(position, size, windows.workspace), isOpen: true };
  }
  // Only accept identifiers that exist in this local, authorized project.
  const local = instruments.instruments;
  const findInstrument = id => isId(id) && local.find(inst => inst.id === id);
  const piano = findInstrument(layout.piano);
  const instrument = findInstrument(layout.instrument);
  if (piano && panels['piano-roll']) panels['piano-roll'].title = 'Piano Roll: ' + piano.name;
  if (instrument && panels['instrument-editor']) panels['instrument-editor'].title = instrument.name;
  const clips = new Set(layout.clips?.length ? arrangement.arrangementClips.map(clip => clip.id) : []);
  const pianoClip = isId(layout.pianoClip) && order.includes('piano-roll') && arrangement.arrangementClips.find(
    clip => clip.id === layout.pianoClip && clip.patternId === layout.pattern && clip.type === 'pattern');
  const full = order.includes(layout.full) ? layout.full : null;
  return {
    windows: {
      panels, panelStack: [...windows.panelStack.filter(id => !SHARED_PANELS.includes(id)), ...order],
      behindFullscreen: full ? behind : [], fullscreenPanel: full, fullscreenHistory: [],
      minimizedPanels: windows.minimizedPanels.filter(p => !SHARED_PANELS.includes(p.id)),
      pianoRollInstrumentId: piano?.id ?? null, pianoRollClipId: pianoClip?.id ?? null, instrumentEditorId: instrument?.id ?? null,
    },
    arrangement: {
      activePatternId: isId(layout.pattern) && Object.hasOwn(arrangement.patterns, layout.pattern)
        ? layout.pattern : arrangement.activePatternId,
      selectedClipIds: ids(layout.clips).filter(id => clips.has(id)),
    },
    channels: ids(layout.channels).filter(findInstrument),
    channel: mixer.mixerTracks.some(track => track.id === layout.channel) ? layout.channel : mixer.activeChannelId,
  };
}

function gridRect(metrics) {
  const { node, left, top, width, height } = metrics;
  const rect = node.getBoundingClientRect();
  return { left: rect.left + left, top: rect.top + top, width, height };
}

export function readPointer(target, clientX, clientY) {
  const node = target?.closest?.('[data-session-panel]');
  const panel = node?.dataset.sessionPanel;
  if (!SHARED_PANELS.includes(panel)) return null;
  const metrics = gridMetrics(panel);
  if (metrics) {
    const box = gridRect(metrics);
    const x = clientX - box.left;
    const y = clientY - box.top;
    if (unit(x / box.width) && unit(y / box.height)) {
      return { panel, grid: true, x: round((x + metrics.viewport.scrollX) / metrics.dx),
        y: round((y + metrics.viewport.scrollY) / metrics.dy) };
    }
  }
  const strip = panel === 'mixer' && target.closest('[data-channel-id]');
  const channel = strip && wireId(strip.dataset.channelId);
  const box = (channel ? strip : node).getBoundingClientRect();
  const x = (clientX - box.left) / box.width;
  const y = (clientY - box.top) / box.height;
  return unit(x) && unit(y) ? { panel, x: round(x), y: round(y), ...(channel && { channel }) } : null;
}

export function locatePointer(point) {
  if (!SHARED_PANELS.includes(point?.panel)) return null;
  if (point.grid) {
    const metrics = gridMetrics(point.panel);
    if (!metrics || !inRange(point.x) || !inRange(point.y)) return null;
    const box = gridRect(metrics);
    const x = point.x * metrics.dx - metrics.viewport.scrollX;
    const y = point.y * metrics.dy - metrics.viewport.scrollY;
    return unit(x / box.width) && unit(y / box.height) ? { x: box.left + x, y: box.top + y } : null;
  }
  if (!unit(point.x) || !unit(point.y)) return null;
  const panel = document.querySelector('[data-session-panel="' + point.panel + '"]');
  if (!panel) return null;
  let box = panel.getBoundingClientRect();
  if (point.panel === 'mixer' && isId(point.channel)) {
    // Compare local IDs instead of putting untrusted channel names into a CSS selector.
    const strip = [...panel.querySelectorAll('[data-channel-id]')].find(node => node.dataset.channelId === point.channel);
    if (!strip) return null;
    box = strip.getBoundingClientRect();
    const scroller = strip.closest('.mixer-2__channels-container');
    if (scroller) {
      const visible = scroller.getBoundingClientRect();
      const delta = Math.max(0, box.right - visible.right) + Math.min(0, box.left - visible.left);
      if (delta) {
        scroller.scrollLeft += delta;
        box = strip.getBoundingClientRect();
      }
    }
  }
  if (!box.width || !box.height) return null;
  return { x: box.left + point.x * box.width, y: box.top + point.y * box.height };
}
