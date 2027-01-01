import { clampVelocity } from '@/lib/utils/velocity';

/**
 * Persistent user preferences for Piano Roll v7.
 * Remembers tool, snap grid, musical scale, zoom, panel visibility,
 * keyboard piano settings, and last edited instrument across sessions.
 */

const STORAGE_KEY = 'dawg-piano-roll-prefs-v1';

const CORE_PERSISTABLE_TOOLS = new Set([
  'paintBrush',
  'select',
  'eraser',
  'slide',
]);

export const DEFAULT_PIANO_ROLL_PREFS = {
  activeTool: 'paintBrush',
  snapValue: 4, // 1/4 Beat
  scaleRoot: 0, // C
  scaleType: 'major',
  scaleHighlightEnabled: true,
  showGhostNotes: true, // what the other instruments play
  showVelocityLane: true,
  showCCLanes: false,
  showNoteProperties: false,
  keyboardPianoSettings: {
    baseOctave: 4,
    scale: 'chromatic',
  },
  zoomX: 1.0,
  zoomY: 1.0,
  lastInstrumentId: null,
  lastNoteLength: null, // null = follow snap grid; number (in steps) = remember resized/clicked note length
  lastNoteVelocity: 100,
};

function sanitizePrefs(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PIANO_ROLL_PREFS };

  const activeTool = CORE_PERSISTABLE_TOOLS.has(raw.activeTool)
    ? raw.activeTool
    : DEFAULT_PIANO_ROLL_PREFS.activeTool;

  const snapValue =
    typeof raw.snapValue === 'number' && Number.isFinite(raw.snapValue) && raw.snapValue >= 0
      ? raw.snapValue
      : typeof raw.snapValue === 'string' && raw.snapValue.endsWith('T')
        ? raw.snapValue
        : DEFAULT_PIANO_ROLL_PREFS.snapValue;

  const scaleRoot =
    typeof raw.scaleRoot === 'number' && raw.scaleRoot >= 0 && raw.scaleRoot <= 11
      ? Math.floor(raw.scaleRoot)
      : DEFAULT_PIANO_ROLL_PREFS.scaleRoot;

  const scaleType =
    typeof raw.scaleType === 'string' && raw.scaleType.length > 0
      ? raw.scaleType
      : DEFAULT_PIANO_ROLL_PREFS.scaleType;

  const zoomX =
    typeof raw.zoomX === 'number' && Number.isFinite(raw.zoomX)
      ? Math.max(0.15, Math.min(6.0, raw.zoomX))
      : DEFAULT_PIANO_ROLL_PREFS.zoomX;

  const zoomY =
    typeof raw.zoomY === 'number' && Number.isFinite(raw.zoomY)
      ? Math.max(0.6, Math.min(2.2, raw.zoomY))
      : DEFAULT_PIANO_ROLL_PREFS.zoomY;

  const kp = raw.keyboardPianoSettings && typeof raw.keyboardPianoSettings === 'object'
    ? {
        baseOctave:
          typeof raw.keyboardPianoSettings.baseOctave === 'number' &&
          raw.keyboardPianoSettings.baseOctave >= 1 &&
          raw.keyboardPianoSettings.baseOctave <= 7
            ? raw.keyboardPianoSettings.baseOctave
            : 4,
        scale:
          typeof raw.keyboardPianoSettings.scale === 'string'
            ? raw.keyboardPianoSettings.scale
            : 'chromatic',
      }
    : { ...DEFAULT_PIANO_ROLL_PREFS.keyboardPianoSettings };

  return {
    activeTool,
    snapValue,
    scaleRoot,
    scaleType,
    scaleHighlightEnabled:
      typeof raw.scaleHighlightEnabled === 'boolean'
        ? raw.scaleHighlightEnabled
        : DEFAULT_PIANO_ROLL_PREFS.scaleHighlightEnabled,
    showGhostNotes:
      typeof raw.showGhostNotes === 'boolean'
        ? raw.showGhostNotes
        : DEFAULT_PIANO_ROLL_PREFS.showGhostNotes,
    showVelocityLane:
      typeof raw.showVelocityLane === 'boolean'
        ? raw.showVelocityLane
        : DEFAULT_PIANO_ROLL_PREFS.showVelocityLane,
    showCCLanes:
      typeof raw.showCCLanes === 'boolean'
        ? raw.showCCLanes
        : DEFAULT_PIANO_ROLL_PREFS.showCCLanes,
    showNoteProperties:
      typeof raw.showNoteProperties === 'boolean'
        ? raw.showNoteProperties
        : DEFAULT_PIANO_ROLL_PREFS.showNoteProperties,
    keyboardPianoSettings: kp,
    zoomX,
    zoomY,
    lastInstrumentId: typeof raw.lastInstrumentId === 'string' ? raw.lastInstrumentId : null,
    lastNoteLength:
      typeof raw.lastNoteLength === 'number' && Number.isFinite(raw.lastNoteLength) && raw.lastNoteLength >= 0.25 && raw.lastNoteLength <= 64
        ? raw.lastNoteLength
        : null,
    lastNoteVelocity:
      typeof raw.lastNoteVelocity === 'number' && Number.isFinite(raw.lastNoteVelocity)
        ? clampVelocity(raw.lastNoteVelocity)
        : DEFAULT_PIANO_ROLL_PREFS.lastNoteVelocity,
  };
}

let cachedPrefs = null;

export function loadPianoRollPrefs() {
  if (cachedPrefs) return cachedPrefs;
  if (typeof window === 'undefined') {
    cachedPrefs = { ...DEFAULT_PIANO_ROLL_PREFS };
    return cachedPrefs;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      cachedPrefs = { ...DEFAULT_PIANO_ROLL_PREFS };
      return cachedPrefs;
    }
    cachedPrefs = sanitizePrefs(JSON.parse(raw));
    return cachedPrefs;
  } catch {
    cachedPrefs = { ...DEFAULT_PIANO_ROLL_PREFS };
    return cachedPrefs;
  }
}

export function savePianoRollPrefs(patch) {
  const current = loadPianoRollPrefs();
  const next = sanitizePrefs({ ...current, ...patch });
  cachedPrefs = next;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota / private mode errors
    }
  }
  return next;
}

export function isPersistableCoreTool(tool) {
  return CORE_PERSISTABLE_TOOLS.has(tool);
}
