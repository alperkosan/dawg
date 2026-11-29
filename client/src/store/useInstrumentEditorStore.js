/**
 * Instrument Editor Store
 * Manages state for the instrument editor panel
 */

import { create } from 'zustand';
import { devtools } from 'zustand/middleware';

const useInstrumentEditorStore = create(
  devtools(
    (set, get) => ({
      // =================== STATE ===================

      // Panel state
      isOpen: false,
      instrumentId: null,
      instrumentData: null,

      // Editor state
      activeTab: 'main', // 'main' | 'effects' | 'modulation'
      isDirty: false,

      // Preview state (renamed from previewNote to avoid colliding with previewNote() action!)
      previewPitch: null,
      isPreviewActive: false,

      // History (for undo/redo)
      history: [],
      historyIndex: -1,
      maxHistorySize: 50,

      // =================== ACTIONS ===================

      /**
       * Open editor for instrument
       */
      /**
       * Open editor for instrument
       */
      openEditor: (instrumentId, instrumentData) => {
        set({
          isOpen: true,
          instrumentId,
          instrumentData,
          activeTab: 'main',
          isDirty: false,
          history: [instrumentData],
          historyIndex: 0,
        });
      },

      /**
       * Close editor
       */
      closeEditor: () => {
        const { isDirty } = get();

        if (isDirty) {
          const confirm = window.confirm('You have unsaved changes. Close anyway?');
          if (!confirm) return;
        }

        set({
          isOpen: false,
          instrumentId: null,
          instrumentData: null,
          activeTab: 'main',
          isDirty: false,
          previewNote: null,
          isPreviewActive: false,
          history: [],
          historyIndex: -1,
        });
      },

      /**
       * Switch active tab
       */
      setActiveTab: (tab) => {
        set({ activeTab: tab });
      },

      /**
       * Update instrument parameter
       * Supports nested paths (e.g., 'oscillators.0.waveform')
       */
      updateParameter: (path, value) => {
        const { instrumentData, history, historyIndex, maxHistorySize } = get();

        if (!instrumentData) return;

        // Deep clone instrument data
        const newData = JSON.parse(JSON.stringify(instrumentData));

        // Navigate to nested property
        const keys = path.split('.');
        let target = newData;

        for (let i = 0; i < keys.length - 1; i++) {
          const key = keys[i];
          if (target[key] === undefined) {
            target[key] = {};
          }
          target = target[key];
        }

        // Set value
        const finalKey = keys[keys.length - 1];
        target[finalKey] = value;

        // Update history (remove future if we're not at the end)
        const newHistory = history.slice(0, historyIndex + 1);
        newHistory.push(newData);

        // Limit history size
        if (newHistory.length > maxHistorySize) {
          newHistory.shift();
        }

        set({
          instrumentData: newData,
          isDirty: true,
          history: newHistory,
          historyIndex: newHistory.length - 1,
        });

        // NOTE: Audio engine updates are now handled directly in editors
        // This store only manages UI state and undo/redo history
        // get()._notifyParameterChange(path, value);
      },

      /**
       * Undo parameter change
       */
      undo: () => {
        const { history, historyIndex, instrumentId } = get();

        if (historyIndex > 0) {
          const newIndex = historyIndex - 1;
          const restored = history[newIndex];
          set({
            instrumentData: restored,
            historyIndex: newIndex,
            isDirty: newIndex > 0,
          });
          if (instrumentId && restored) {
            import('@/lib/core/AudioEngineGlobal').then(({ AudioEngineGlobal }) => {
              AudioEngineGlobal.get()?.updateInstrumentParameters?.(instrumentId, restored);
            }).catch(() => {});
          }
        }
      },

      /**
       * Redo parameter change
       */
      redo: () => {
        const { history, historyIndex, instrumentId } = get();

        if (historyIndex < history.length - 1) {
          const newIndex = historyIndex + 1;
          const restored = history[newIndex];
          set({
            instrumentData: restored,
            historyIndex: newIndex,
            isDirty: true,
          });
          if (instrumentId && restored) {
            import('@/lib/core/AudioEngineGlobal').then(({ AudioEngineGlobal }) => {
              AudioEngineGlobal.get()?.updateInstrumentParameters?.(instrumentId, restored);
            }).catch(() => {});
          }
        }
      },

      /**
       * Preview a note
       */
      previewNote: (pitch) => {
        set({
          previewPitch: pitch,
          isPreviewActive: true,
        });
      },

      /**
       * Stop preview
       */
      stopPreview: () => {
        set({
          previewPitch: null,
          isPreviewActive: false,
        });
      },

      /**
       * Save current state
       */
      save: async () => {
        const { instrumentData, instrumentId } = get();

        if (!instrumentData || !instrumentId) return;

        try {
          // Lazy import to avoid circular deps at module init
          const { useInstrumentsStore } = await import('./useInstrumentsStore');
          const updateInstrument = useInstrumentsStore.getState().updateInstrument;
          if (typeof updateInstrument === 'function') {
            await updateInstrument(instrumentId, instrumentData, false);
          }
          console.log('💾 Saved instrument to store:', instrumentId);
          set({ isDirty: false, history: [instrumentData], historyIndex: 0 });
        } catch (e) {
          console.error('❌ Failed to save instrument:', e);
        }
      },

      /**
       * Revert to saved state
       */
      revert: () => {
        const { history, instrumentId } = get();

        if (history.length > 0) {
          const restored = history[0];
          set({
            instrumentData: restored,
            historyIndex: 0,
            isDirty: false,
          });
          if (instrumentId && restored) {
            import('@/lib/core/AudioEngineGlobal').then(({ AudioEngineGlobal }) => {
              AudioEngineGlobal.get()?.updateInstrumentParameters?.(instrumentId, restored);
            }).catch(() => {});
          }
        }
      },

      /**
       * Load preset
       */
      loadPreset: (presetData) => {
        const { history, maxHistorySize } = get();

        const newHistory = [...history, presetData];

        if (newHistory.length > maxHistorySize) {
          newHistory.shift();
        }

        set({
          instrumentData: presetData,
          history: newHistory,
          historyIndex: newHistory.length - 1,
          isDirty: true,
        });
      },

      // =================== INTERNAL ===================

      /**
       * Notify parameter change listeners
       * @private
       */
      _notifyParameterChange: (path, value) => {
        // Dispatch custom event for real-time audio updates
        window.dispatchEvent(new CustomEvent('instrumentParameterChange', {
          detail: {
            instrumentId: get().instrumentId,
            path,
            value,
          },
        }));
      },

      // =================== GETTERS ===================

      /**
       * Get parameter value by path
       */
      getParameter: (path) => {
        const { instrumentData } = get();

        if (!instrumentData) return undefined;

        const keys = path.split('.');
        let value = instrumentData;

        for (const key of keys) {
          if (value === undefined || value === null) return undefined;
          value = value[key];
        }

        return value;
      },

      /**
       * Check if can undo
       */
      canUndo: () => {
        const { historyIndex } = get();
        return historyIndex > 0;
      },

      /**
       * Check if can redo
       */
      canRedo: () => {
        const { history, historyIndex } = get();
        return historyIndex < history.length - 1;
      },

    }),
    { name: 'InstrumentEditor' }
  )
);

export default useInstrumentEditorStore;
