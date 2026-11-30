/**
 * PIANO ROLL TOOL MANAGER
 *
 * Centralized tool system for Piano Roll note manipulation
 * - Persists last core tool via pianoRollPrefs
 * - Remembers previous core tool for instant Tab / repeat-key toggling (e.g. Paint <-> Select)
 * - Supports instant 1-key switching (B/1, V/2, E/3, G/4) when Musical Typing is OFF + Alt+key fallback
 */
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { loadPianoRollPrefs, savePianoRollPrefs, isPersistableCoreTool } from '../pianoRollPrefs';
import { CURSORS } from '@/lib/ui/cursorSystem';

export const TOOL_TYPES = {
  SELECT: 'select',           // Default selection tool
  PAINT_BRUSH: 'paintBrush',  // Draw notes
  CHOPPER: 'chopper',         // Slice/chop notes
  STRUMIZER: 'strumizer',     // Create strumming patterns
  ARPEGGIATOR: 'arpeggiator', // Create arpeggios
  ERASER: 'eraser',           // Erase notes
  FLAM: 'flam',               // Create flam effect
  RANDOMIZER: 'randomizer',   // Randomize note properties
  FLIP: 'flip',               // Flip notes horizontally/vertically
  SLIDE: 'slide'              // Create slide connections between notes
};

export const CORE_TOOLS = [
  TOOL_TYPES.PAINT_BRUSH,
  TOOL_TYPES.SELECT,
  TOOL_TYPES.ERASER,
  TOOL_TYPES.SLIDE,
];

export const TRANSFORM_TOOLS = [
  TOOL_TYPES.CHOPPER,
  TOOL_TYPES.STRUMIZER,
  TOOL_TYPES.ARPEGGIATOR,
  TOOL_TYPES.FLAM,
  TOOL_TYPES.RANDOMIZER,
  TOOL_TYPES.FLIP,
];

export const TOOL_SHORTCUTS = {
  [TOOL_TYPES.SELECT]: 'v',         // V / 2 / Alt+V
  [TOOL_TYPES.PAINT_BRUSH]: 'b',    // B / 1 / Alt+B
  [TOOL_TYPES.ERASER]: 'e',         // E / 3 / Alt+E
  [TOOL_TYPES.SLIDE]: 'g',          // G / 4 / Alt+G
  [TOOL_TYPES.CHOPPER]: 'c',        // C / Alt+C
  [TOOL_TYPES.STRUMIZER]: 's',      // Alt+S
  [TOOL_TYPES.ARPEGGIATOR]: 'a',    // Alt+A
  [TOOL_TYPES.FLAM]: 'f',           // Alt+F
  [TOOL_TYPES.RANDOMIZER]: 'r',     // Alt+R
  [TOOL_TYPES.FLIP]: 'l',           // Alt+L
};

export const CORE_NUMBER_SHORTCUTS = {
  '1': TOOL_TYPES.PAINT_BRUSH,
  '2': TOOL_TYPES.SELECT,
  '3': TOOL_TYPES.ERASER,
  '4': TOOL_TYPES.SLIDE,
};

export const TOOL_INFO = {
  [TOOL_TYPES.SELECT]: {
    name: 'Select',
    hotkey: 'V',
    numberKey: '2',
    description: 'Select, move and resize notes',
    cursor: CURSORS.default
  },
  [TOOL_TYPES.PAINT_BRUSH]: {
    name: 'Paint',
    hotkey: 'B',
    numberKey: '1',
    description: 'Draw notes by clicking or dragging',
    cursor: CURSORS.draw
  },
  [TOOL_TYPES.ERASER]: {
    name: 'Eraser',
    hotkey: 'E',
    numberKey: '3',
    description: 'Erase notes by clicking or dragging',
    cursor: CURSORS.erase
  },
  [TOOL_TYPES.SLIDE]: {
    name: 'Slide',
    hotkey: 'G',
    numberKey: '4',
    description: 'Create portamento slide connections between notes',
    cursor: CURSORS.slide
  },
  [TOOL_TYPES.CHOPPER]: {
    name: 'Chopper',
    hotkey: 'C',
    description: 'Slice selected notes into smaller rhythmic divisions',
    cursor: CURSORS.slice
  },
  [TOOL_TYPES.STRUMIZER]: {
    name: 'Strum',
    hotkey: 'Alt+S',
    description: 'Create guitar-style strumming from selected chords',
    cursor: CURSORS.grab
  },
  [TOOL_TYPES.ARPEGGIATOR]: {
    name: 'Arpeggio',
    hotkey: 'Alt+A',
    description: 'Generate arpeggio patterns from selected notes',
    cursor: CURSORS.copy
  },
  [TOOL_TYPES.FLAM]: {
    name: 'Flam',
    hotkey: 'Alt+F',
    description: 'Create quick ghost repetitions for realistic drums',
    cursor: CURSORS.pointer
  },
  [TOOL_TYPES.RANDOMIZER]: {
    name: 'Randomize',
    hotkey: 'Alt+R',
    description: 'Humanize timing, velocity, pitch, or duration',
    cursor: CURSORS.pointer
  },
  [TOOL_TYPES.FLIP]: {
    name: 'Flip',
    hotkey: 'Alt+L',
    description: 'Mirror notes horizontally or vertically',
    cursor: CURSORS.move
  }
};

class PianoRollToolManager {
  constructor() {
    const saved = loadPianoRollPrefs();
    this.activeTool = saved.activeTool || TOOL_TYPES.PAINT_BRUSH;
    this.previousCoreTool =
      this.activeTool === TOOL_TYPES.PAINT_BRUSH ? TOOL_TYPES.SELECT : TOOL_TYPES.PAINT_BRUSH;
    this.keyboardPianoModeActive = false;
    this.toolSettings = {
      [TOOL_TYPES.PAINT_BRUSH]: {
        velocity: 0.8,
        duration: 1,
        snap: true
      },
      [TOOL_TYPES.CHOPPER]: {
        divisions: 4,
        preserveVelocity: true
      },
      [TOOL_TYPES.STRUMIZER]: {
        strumSpeed: 0.05,
        direction: 'down',
        humanize: 0.2
      },
      [TOOL_TYPES.ARPEGGIATOR]: {
        pattern: 'up',
        octaves: 1,
        speed: 0.25,
        gate: 0.8
      },
      [TOOL_TYPES.FLAM]: {
        repeats: 3,
        spacing: 0.05,
        velocityDecay: 0.15,
        reverse: false
      },
      [TOOL_TYPES.RANDOMIZER]: {
        randomizeTiming: true,
        timingAmount: 0.1,
        randomizeVelocity: true,
        velocityAmount: 0.2,
        randomizePitch: false,
        pitchRange: 2,
        randomizeDuration: false,
        durationAmount: 0.2
      },
      [TOOL_TYPES.FLIP]: {
        direction: 'vertical',
        pivotMode: 'auto'
      }
    };
    this.listeners = new Set();
  }

  /**
   * Set active tool and persist if it is a core tool
   */
  setActiveTool(toolType, { silent = false } = {}) {
    if (!Object.values(TOOL_TYPES).includes(toolType)) {
      console.warn('Invalid tool type:', toolType);
      return;
    }

    if (this.activeTool === toolType) return;

    if (isPersistableCoreTool(this.activeTool)) {
      this.previousCoreTool = this.activeTool;
    }

    this.activeTool = toolType;

    if (isPersistableCoreTool(toolType)) {
      savePianoRollPrefs({ activeTool: toolType });
    }

    if (!silent) {
      this._notifyListeners('tool-changed', {
        tool: toolType,
        previousCoreTool: this.previousCoreTool
      });
    }
  }

  /**
   * Instantly toggle between current tool and the previous core tool (e.g. Paint <-> Select)
   */
  toggleQuickTool() {
    const fallback =
      this.activeTool === TOOL_TYPES.PAINT_BRUSH ? TOOL_TYPES.SELECT : TOOL_TYPES.PAINT_BRUSH;
    const target =
      this.previousCoreTool && this.previousCoreTool !== this.activeTool
        ? this.previousCoreTool
        : fallback;
    this.setActiveTool(target);
    return target;
  }

  getActiveTool() {
    return this.activeTool;
  }

  getPreviousCoreTool() {
    return this.previousCoreTool;
  }

  getToolSettings(toolType) {
    return this.toolSettings[toolType] || {};
  }

  updateToolSettings(toolType, settings) {
    if (this.toolSettings[toolType]) {
      this.toolSettings[toolType] = {
        ...this.toolSettings[toolType],
        ...settings
      };
      this._notifyListeners('settings-changed', { tool: toolType, settings });
    }
  }

  /**
   * Handle keyboard shortcuts (Alt+key always, 1-4 core keys when Musical Typing is OFF)
   */
  handleKeyPress(e) {
    if (e.ctrlKey || e.metaKey) return false;

    const key = e.key.toLowerCase();

    // Alt + key works for all 10 tools
    if (e.altKey) {
      for (const [toolType, shortcut] of Object.entries(TOOL_SHORTCUTS)) {
        if (shortcut === key) {
          e.preventDefault();
          this.setActiveTool(toolType);
          return true;
        }
      }
      return false;
    }

    // Bare number keys 1-4 switch core tools instantly when Musical Typing is OFF
    if (!this.keyboardPianoModeActive && !e.shiftKey && CORE_NUMBER_SHORTCUTS[key]) {
      e.preventDefault();
      this.setActiveTool(CORE_NUMBER_SHORTCUTS[key]);
      return true;
    }

    return false;
  }

  subscribe(callback) {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  _notifyListeners(event, data) {
    this.listeners.forEach(listener => {
      try {
        listener(event, data);
      } catch (error) {
        console.error('Tool listener error:', error);
      }
    });
  }

  getCursor() {
    return TOOL_INFO[this.activeTool]?.cursor || 'default';
  }

  requiresSelection(toolType = this.activeTool) {
    return TRANSFORM_TOOLS.includes(toolType);
  }
}

let toolManagerInstance = null;

export function getToolManager() {
  if (!toolManagerInstance) {
    toolManagerInstance = new PianoRollToolManager();
    toolManagerInstance.keyboardPianoModeActive = usePlaybackStore.getState().keyboardPianoMode;
    usePlaybackStore.subscribe((state) => {
      toolManagerInstance.keyboardPianoModeActive = state.keyboardPianoMode;
    });
  }
  return toolManagerInstance;
}

export default PianoRollToolManager;
