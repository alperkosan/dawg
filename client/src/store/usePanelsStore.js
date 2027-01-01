// src/store/usePanelsStore.js
// Ses motorundan bağımsız, sadece UI panellerini yönetir.
import { create } from 'zustand';
import { panelDefinitions } from '@/config/panelDefinitions';
import { centered, freePosition, isPanelCovered, isPanelVisible } from '@/lib/utils/windowManager';
import { PANEL_IDS } from '@/config/constants';
import { getPlate } from '@/components/plugins/kit/plates';

// Pencerelerin yeri ve boyutu tarayıcıda saklanır, her açılışta kaldığı yerden gelir.
const LAYOUT_KEY = 'dawg.windowLayout';
const savedLayout = (() => {
  try {
    return JSON.parse(localStorage.getItem(LAYOUT_KEY)) || {};
  } catch {
    return {};
  }
})();
const isPoint = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y);
const isSize = (s) => s?.width > 0 && s?.height > 0;

// Başlangıç durumunu panel tanımlarından dinamik olarak oluştur.
const initialPanelsState = Object.keys(panelDefinitions).reduce((acc, id) => {
  const def = panelDefinitions[id];
  acc[id] = {
    id,
    title: def.title,
    isOpen: id === PANEL_IDS.CHANNEL_RACK || id === PANEL_IDS.MIXER_2, // Channel Rack ve Mixer_2 açık
    isMinimized: false,
    position: isPoint(savedLayout[id]?.position) ? savedLayout[id].position : def.initialPos,
    size: isSize(savedLayout[id]?.size) ? savedLayout[id].size : def.initialSize
  };
  return acc;
}, {});

const without = (list, id) => list.filter((x) => x !== id);

export const usePanelsStore = create((set, get) => ({
  panels: initialPanelsState,
  panelStack: [PANEL_IDS.CHANNEL_RACK, PANEL_IDS.MIXER_2], // Hangi panelin en üstte olduğunu takip eder
  fullscreenPanel: null, // zemini kaplayan pencere; sonra açılanlar üstünde yüzer
  behindFullscreen: [], // tam ekrana geçilirken açık olan pencereler, öne çağrılana kadar arkada bekler
  fullscreenHistory: [], // üst üste tam ekran: [{ id, behind }]
  workspace: { width: 0, height: 0 },
  minimizedPanels: [],

  // Editörler için özel state'ler
  editingInstrumentId: null, // Hangi enstrümanın düzenlendiği
  instrumentEditorId: null, // Enstrüman penceresinde açık olan enstrüman
  editingClipId: null, // Hangi audio clip'in düzenlendiği (arrangement'tan)
  editorBuffer: null,      // Sample Editor için anlık AudioBuffer
  editorClipData: null, // Sample Editor için clip metadata (name, color, etc.)
  pianoRollInstrumentId: null,
  pianoRollClipId: null,

  // ✅ NEW: Global modal states (rendered at App level to avoid overflow issues)
  isAudioExportPanelOpen: false,
  isInstrumentPickerOpen: false,
  replacingChannelId: null, // the picker then looks for another sound for this channel
  isPresetLibraryOpen: false,
  isCoProducerOpen: false,
  isPerformanceTestOpen: false, // ✅ PHASE 1: Performance test panel

  // --- EYLEMLER (ACTIONS) ---

  setEditorBuffer: (buffer) => set({ editorBuffer: buffer }),
  setEditorClipData: (clipData) => set({ editorClipData: clipData }),

  // ✅ NEW: Modal state management
  setAudioExportPanelOpen: (isOpen) => set({ isAudioExportPanelOpen: isOpen }),
  setInstrumentPickerOpen: (isOpen, replacingChannelId = null) => set({ isInstrumentPickerOpen: isOpen, replacingChannelId }),
  setPresetLibraryOpen: (isOpen) => {
    console.log('🔧 usePanelsStore - setPresetLibraryOpen called with:', isOpen);
    set({ isPresetLibraryOpen: isOpen });
    console.log('🔧 usePanelsStore - state after set:', get().isPresetLibraryOpen);
  },
  setCoProducerOpen: (isOpen) => set({ isCoProducerOpen: isOpen }),
  toggleCoProducer: () => set(state => ({ isCoProducerOpen: !state.isCoProducerOpen })),
  setPerformanceTestOpen: (isOpen) => set({ isPerformanceTestOpen: isOpen }),
  togglePerformanceTest: () => set(state => ({ isPerformanceTestOpen: !state.isPerformanceTestOpen })),

  // Minimize edilmiş panellerin listesini güncelleyen özel fonksiyon.
  _updateMinimizedPanels: () => {
    const minimized = Object.values(get().panels).filter(p => p.isMinimized);
    set({ minimizedPanels: minimized });
  },

  setWorkspace: (width, height) => set({ workspace: { width, height } }),

  bringPanelToFront: (panelId) => {
    // Daha önce tam ekran olan bir pencere öne çağrılırsa yine tam ekran gelir
    if (get().fullscreenHistory.some((h) => h.id === panelId)) {
      get()._enterFullscreen(panelId);
      return;
    }
    set(state => {
      const onTop = state.panelStack[state.panelStack.length - 1] === panelId;
      const behind = state.behindFullscreen.includes(panelId);
      if (onTop && !behind) return state;
      return {
        panelStack: onTop ? state.panelStack : [...without(state.panelStack, panelId), panelId],
        behindFullscreen: behind ? without(state.behindFullscreen, panelId) : state.behindFullscreen
      };
    });
  },

  _enterFullscreen: (panelId) => set(state => {
    const { fullscreenPanel, behindFullscreen } = state;
    const history = state.fullscreenHistory.filter((h) => h.id !== panelId);
    return {
      fullscreenPanel: panelId,
      fullscreenHistory: fullscreenPanel && fullscreenPanel !== panelId ? [...history, { id: fullscreenPanel, behind: behindFullscreen }] : history,
      behindFullscreen: Object.values(state.panels).filter((p) => p.isOpen && p.id !== panelId).map((p) => p.id),
      panelStack: [...without(state.panelStack, panelId), panelId]
    };
  }),

  // Tam ekrandan çıkınca altındaki düzen (varsa bir önceki tam ekran) geri gelir
  _leaveFullscreen: (panelId) => set(state => {
    if (state.fullscreenPanel !== panelId) {
      return { fullscreenHistory: state.fullscreenHistory.filter((h) => h.id !== panelId) };
    }
    const history = state.fullscreenHistory.filter((h) => state.panels[h.id]?.isOpen);
    const previous = history.pop();
    return {
      fullscreenPanel: previous?.id ?? null,
      fullscreenHistory: history,
      behindFullscreen: without(previous?.behind ?? [], panelId)
    };
  }),

  // Paneli açar ya da açıksa öne getirir. Pencere bıraktığın yerde açılır.
  openPanel: (panelId, changes = {}) => {
    const state = get();
    const panel = { ...state.panels[panelId], ...changes, id: panelId };
    if (!state.panels[panelId]?.isOpen) {
      panel.position = freePosition(state, panelId, panel.position || centered(state.workspace, panel.size || undefined));
    }
    const { wasFullscreen, fullscreen, ...rest } = panel;
    set({ panels: { ...state.panels, [panelId]: { ...rest, isOpen: true, isMinimized: false } } });
    if (fullscreen || wasFullscreen) get()._enterFullscreen(panelId);
    else get().bringPanelToFront(panelId);
    get()._updateMinimizedPanels();
  },

  closePanel: (panelId) => {
    const panel = get().panels[panelId];
    if (!panel) return;
    set(state => ({
      panels: { ...state.panels, [panelId]: { ...panel, isOpen: false, isMinimized: false, wasFullscreen: false } },
      behindFullscreen: without(state.behindFullscreen, panelId),
      // Panel kapanırsa, ilgili enstrüman ID'sini de temizle.
      ...(panelId === PANEL_IDS.PIANO_ROLL && { pianoRollInstrumentId: null, pianoRollClipId: null }),
      ...(panelId === PANEL_IDS.SAMPLE_EDITOR && { editingInstrumentId: null })
    }));
    get()._leaveFullscreen(panelId);
    get()._updateMinimizedPanels();
  },

  // Düğme ve kısayollar: kapalıysa aç, başka pencerenin altındaysa öne getir, görünüyorsa kapat.
  togglePanel: (panelId) => {
    const state = get();
    if (!state.panels[panelId]) return;
    if (state.panels[panelId].isOpen && !isPanelCovered(state, panelId)) state.closePanel(panelId);
    else state.openPanel(panelId);
  },

  // Bir paneli tam ekran yapar veya eski haline getirir.
  handleMaximize: (panelId) => {
    if (get().fullscreenPanel === panelId) {
      get()._leaveFullscreen(panelId);
      if (isPanelVisible(get(), panelId)) get().bringPanelToFront(panelId);
    } else get()._enterFullscreen(panelId);
  },

  // Bir paneli görev çubuğuna küçültür. Tam ekransa geri gelince yine tam ekran olur.
  handleMinimize: (panelId, title) => {
    set(state => ({
      panels: { ...state.panels, [panelId]: { ...state.panels[panelId], isOpen: false, isMinimized: true, title, wasFullscreen: state.fullscreenPanel === panelId } },
      behindFullscreen: without(state.behindFullscreen, panelId)
    }));
    get()._leaveFullscreen(panelId);
    get()._updateMinimizedPanels();
  },

  // Görev çubuğundan bir paneli geri yükler.
  handleRestore: (panelId) => get().openPanel(panelId),

  // Bir panelin pozisyonunu veya boyutunu günceller (DraggableWindow'dan gelir).
  updatePanelState: (panelId, newState) => {
    set(state => ({
      panels: { ...state.panels, [panelId]: { ...state.panels[panelId], ...newState } }
    }));
  },

  // Bir enstrümanı düzenlemek için ilgili editör panelini açar.
  handleEditInstrument: (instrument) => {
    if (!instrument) return;
    set({ instrumentEditorId: instrument.id });
    get().openPanel('instrument-editor', { title: instrument.name });
  },

  // Bir enstrüman için Piano Roll panelini açar.
  openPianoRollForInstrument: (instrument, clipId = null) => {
    if (!instrument && !clipId) return;
    set({ pianoRollClipId: clipId, ...(instrument && { pianoRollInstrumentId: instrument.id }) });
    get().openPanel(PANEL_IDS.PIANO_ROLL, instrument ? { title: 'Piano Roll: ' + instrument.name } : {});
  },

  // Plugin penceresini açar, öne getirir ya da kapatır (togglePanel ile aynı kural).
  togglePluginPanel: (effect, track) => {
    const panelId = `effect-${effect.id}`;
    if (get().panels[panelId]?.isOpen) {
      get().togglePanel(panelId);
      return;
    }
    get().openPanel(panelId, {
      type: 'plugin', // WorkspacePanel bu alana göre plugin çizer
      title: `${getPlate(effect.type).name} — ${track.name || 'Track'}`,
      size: get().panels[panelId]?.size ?? null, // null: pluginin kendi boyutu
      effectId: effect.id,
      trackId: track.id
    });
  },
}));

// Yer ve boyutları sakla (plugin pencereleri projeye ait olduğu için hariç)
let layoutTimer = null;
usePanelsStore.subscribe((state, previous) => {
  if (state.panels === previous.panels && state.sharingSession === previous.sharingSession) return;
  clearTimeout(layoutTimer);
  // The other studio's layout must not replace this browser's saved window geometry.
  if (state.sharingSession || previous.sharingSession) return;
  layoutTimer = setTimeout(() => {
    const layout = {};
    for (const id of Object.keys(panelDefinitions)) {
      const { position, size } = usePanelsStore.getState().panels[id];
      layout[id] = { position, size };
    }
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
    } catch { /* depolama kapalı ya da dolu */ }
  }, 400);
});
