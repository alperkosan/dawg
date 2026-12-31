// src/layout/WorkspacePanel.jsx

import React, { Suspense } from 'react';
import EventBus from '@/lib/core/EventBus';
import { useCompactStudio } from '@/hooks/useCompactStudio';
import DraggableWindow from '@/components/layout/DraggableWindow';
import FileBrowserPanel from '@/features/file_browser/FileBrowserPanel';
import CoProducerPanel from '@/features/co_producer/CoProducerPanel';
import { useShallow } from 'zustand/react/shallow';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { useThemeStore } from '@/store/useThemeStore';
import { activePanel, fitToWorkspace, isPanelVisible, panelLayer } from '@/lib/utils/windowManager';
import { panelRegistry, panelDefinitions } from '@/config/panelConfig';
import { panelIcon, panelTitle } from '@/config/panelDefinitions';
import { useLocale } from '@/store/useLocaleStore';
import { pluginRegistry } from '@/config/pluginConfig';
import PluginContainer from '@/components/plugins/container/PluginContainer';
import { AudioContextService } from '@/lib/services/AudioContextService';
import { EffectService } from '@/lib/services/EffectService';
import { CURSORS, setGlobalCursor, clearGlobalCursor } from '@/lib/ui/cursorSystem';

// Atmospheric effects
import MatrixRain from '@/components/effects/MatrixRain';
import CyberpunkScanlines from '@/components/effects/CyberpunkScanlines';
import OceanBubbles from '@/components/effects/OceanBubbles';
import RetroMiamiGrid from '@/components/effects/RetroMiamiGrid';
import ParticlesEffect from '@/components/effects/ParticlesEffect';

import { useFileBrowserStore } from '@/store/useFileBrowserStore';
import AudioRecordingPanel from '@/components/audio/AudioRecordingPanel';


function WorkspacePanel() {
  const { t } = useLocale();
  const panelsState = usePanelsStore(useShallow(state => ({
    panels: state.panels, panelStack: state.panelStack, behindFullscreen: state.behindFullscreen,
    fullscreenPanel: state.fullscreenPanel, workspace: state.workspace,
    pianoRollInstrumentId: state.pianoRollInstrumentId, editingInstrumentId: state.editingInstrumentId,
    bringPanelToFront: state.bringPanelToFront, closePanel: state.closePanel,
    handleMinimize: state.handleMinimize, handleMaximize: state.handleMaximize,
    updatePanelState: state.updatePanelState
  })));
  const {
    panels, fullscreenPanel, workspace, pianoRollInstrumentId, editingInstrumentId,
    bringPanelToFront, closePanel, handleMinimize, handleMaximize, updatePanelState
  } = panelsState;
  const active = activePanel(panelsState);
  const mainRef = React.useRef(null);

  // Windows are kept inside this area, also when the browser window or a sidebar changes size
  React.useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      usePanelsStore.getState().setWorkspace(Math.floor(entry.contentRect.width), Math.floor(entry.contentRect.height));
    });
    observer.observe(mainRef.current);
    return () => observer.disconnect();
  }, []);

  const isBrowserVisible = useFileBrowserStore(state => state.isBrowserVisible);
  const isCoProducerOpen = usePanelsStore(state => state.isCoProducerOpen);
  const [sidebarWidth, setSidebarWidth] = React.useState(280);
  const [rightSidebarWidth, setRightSidebarWidth] = React.useState(300);
  const [isResizing, setIsResizing] = React.useState(false);
  const [isResizingRight, setIsResizingRight] = React.useState(false);
  const [isAudioRecordingOpen, setIsAudioRecordingOpen] = React.useState(false);

  // Ctrl+Shift+R belongs to the browser (hard reload).
  React.useEffect(() => {
    const toggle = () => setIsAudioRecordingOpen(open => !open);
    const handleKeyDown = (event) => {
      if (!event.ctrlKey || !event.altKey || event.metaKey || event.shiftKey || event.code !== 'KeyR') return;
      if (event.repeat || event.target?.isContentEditable || event.target?.closest?.('input, textarea, select')) return;
      event.preventDefault();
      toggle();
    };
    EventBus.on('ui:toggle-audio-recording', toggle);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      EventBus.off('ui:toggle-audio-recording', toggle);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const handleMouseDown = (e) => {
    e.preventDefault();
    setIsResizing(true);
    setGlobalCursor('resizeCol');
    document.body.style.userSelect = 'none';
  };

  React.useEffect(() => {
    if (!isResizing) return;

    const handleMouseMove = (e) => {
      const newWidth = Math.max(200, Math.min(600, e.clientX));
      setSidebarWidth(newWidth);
    };

    const handleMouseUp = () => {
      setIsResizing(false);
      clearGlobalCursor();
      document.body.style.userSelect = '';
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing]);

  // Right Sidebar Resizing
  const handleMouseDownRight = (e) => {
    e.preventDefault();
    setIsResizingRight(true);
    setGlobalCursor('resizeCol');
    document.body.style.userSelect = 'none';
  };

  React.useEffect(() => {
    if (!isResizingRight) return;

    const handleMouseMove = (e) => {
      const newWidth = Math.max(250, Math.min(500, window.innerWidth - e.clientX));
      setRightSidebarWidth(newWidth);
    };

    const handleMouseUp = () => {
      setIsResizingRight(false);
      clearGlobalCursor();
      document.body.style.userSelect = '';
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizingRight]);

  const pianoRollInstrument = useInstrumentsStore(state =>
    pianoRollInstrumentId && state.instruments.find(i => i.id === pianoRollInstrumentId));
  const editingInstrument = useInstrumentsStore(state =>
    editingInstrumentId && state.instruments.find(i => i.id === editingInstrumentId));
  const hasPluginWindow = Object.values(panels).some(panel =>
    panel.type === 'plugin' && isPanelVisible(panelsState, panel.id));
  const mixerTracks = useMixerStore(state => hasPluginWindow ? state.mixerTracks : null);
  const handleMixerEffectChange = useMixerStore(state => state.handleMixerEffectChange);

  // Get active theme & effects toggle for atmospheric effects
  const activeTheme = useThemeStore(state => {
    const { themes, activeThemeId } = state;
    return themes.find(t => t.id === activeThemeId) || themes[0];
  });
  const effectsEnabled = useThemeStore(state => state.effectsEnabled);

  const baseZIndex = 10;

  // Mobile & reduced-motion detection
  const isMobile = useCompactStudio();
  React.useEffect(() => {
    if (isMobile) useFileBrowserStore.getState().setBrowserVisible(false);
  }, [isMobile]);
  const [prefersReducedMotion, setPrefersReducedMotion] = React.useState(
    () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false
  );

  React.useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const handleMotion = (e) => setPrefersReducedMotion(e.matches);
    mq?.addEventListener?.('change', handleMotion);
    return () => {
      mq?.removeEventListener?.('change', handleMotion);
    };
  }, []);

  // Data-driven atmospheric effect renderer bound to activeTheme.effect
  const renderThemeEffect = () => {
    if (!effectsEnabled || prefersReducedMotion) return null;
    const effect = activeTheme?.effect;
    if (!effect || !effect.type || effect.type === 'none') return null;

    const z = activeTheme?.zenith || {};
    const primaryColor = effect.color || z['accent-cool'] || activeTheme?.colors?.primary || '#F2EFEA';
    const secondaryColor = effect.secondaryColor || z['accent-hot'] || activeTheme?.colors?.accent || null;
    const opacity = effect.opacity ?? 0.11;
    const speed = effect.speed ?? 0.3;

    switch (effect.type) {
      case 'matrix':
        return <MatrixRain opacity={opacity} fontSize={effect.fontSize || 14} speed={speed} />;

      case 'scanlines':
        return <CyberpunkScanlines opacity={opacity} speed={speed} />;

      case 'bubbles':
        return <OceanBubbles opacity={opacity} count={effect.count || 10} />;

      case 'miami-grid':
        return <RetroMiamiGrid opacity={opacity} speed={speed} />;

      case 'stars':
      case 'snow':
      case 'petals':
      case 'fireflies':
      case 'sparkles':
        return (
          <ParticlesEffect
            type={effect.type}
            count={effect.count || 20}
            color={primaryColor}
            secondaryColor={secondaryColor}
            opacity={opacity}
            speed={speed}
            size={effect.size || { min: 1, max: 2.5 }}
          />
        );

      default:
        return null;
    }
  };

  return (
    // 'workspace' sınıfı artık display: flex kullanıyor.
    <div className={isMobile ? "workspace workspace--compact" : "workspace"}>
      {isBrowserVisible && (
        <>
          {/* Mobile Backdrop */}
          {isMobile && (
            <div
              style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 199 }}
              onClick={() => useFileBrowserStore.getState().setBrowserVisible(false)}
            />
          )}
          <div style={{
            width: isMobile ? '80%' : sidebarWidth,
            maxWidth: isMobile ? '300px' : 'none',
            position: isMobile ? 'absolute' : 'relative',
            flexShrink: 0,
            height: '100%',
            zIndex: isMobile ? 200 : 'auto',
            background: 'var(--zenith-bg-secondary)',
            boxShadow: isMobile ? '4px 0 12px rgba(0,0,0,0.5)' : 'none'
          }}>
            <FileBrowserPanel />
            {!isMobile && (
              <div
                onMouseDown={handleMouseDown}
                style={{
                  position: 'absolute',
                  top: 0,
                  right: -4,
                  width: 8,
                  height: '100%',
                  cursor: CURSORS.resizeCol,
                  zIndex: 100,
                  // Visual indicator on hover/drag
                  background: isResizing ? 'rgba(255,255,255,0.1)' : 'transparent',
                }}
                className="hover:bg-white/5 transition-colors"
              />
            )}
          </div>
        </>
      )}
      {/* 'workspace__main-content' flex-grow: 1 ile geri kalan alanı kaplayacak */}
      <div className="workspace__main-content" ref={mainRef}>
        {/* Atmospheric effects layer (above darkroom textures, below floating windows) */}
        <div className="workspace__effect-layer" aria-hidden="true">
          {renderThemeEffect()}
        </div>
        {Object.values(panels).map(panel => {
          // Fullscreen desktop windows form a stack. A phone has room for just the active editor.
          if (isMobile ? panel.id !== active : !isPanelVisible(panelsState, panel.id)) return null;
          const isMaximized = isMobile || fullscreenPanel === panel.id;

          let PanelContent;
          let panelDef = panelDefinitions[panel.id];
          const componentProps = { key: panel.id };
          componentProps.isVisible = true;

          if (panel.type === 'plugin') {
            const track = mixerTracks.find(t => t.id === panel.trackId);
            const effect = track?.insertEffects?.find(fx => fx.id === panel.effectId) || track?.effects?.find(fx => fx.id === panel.effectId);

            if (!track || !effect) {
              // Auto-close the orphaned panel
              setTimeout(() => closePanel(panel.id), 100);
              return null;
            }

            const definition = pluginRegistry[effect.type];
            const PluginUIComponent = definition?.uiComponent;

            if (!PluginUIComponent) {
              console.warn('⚠️ Plugin UI component not found for:', effect.type);
              return <div>Plugin UI for {effect.type} not found.</div>;
            }

            const handlePluginChange = (param, value) => {
              handleMixerEffectChange(track.id, effect.id, param, value);
            };

            panelDef = {
              minSize: definition.minSize || { width: 350, height: 200 },
              initialSize: definition.initialSize || { width: 450, height: 300 },
              frameless: definition.plate === true
            };

            // Get the effect node for visualization
            const effectNode = EffectService.getEffectNode(track.id, effect.id);

            // These plugins render their own controls without the shared PluginContainer.
            const usesV2Container = ['MultiBandEQ', 'ModernDelay', 'OTT', 'ModernReverb', 'Compressor', 'Saturator', 'TidalFilter', 'StardustChorus', 'VortexPhaser', 'OrbitPanner', 'ArcadeCrusher', 'Vinyl', 'Bugu', 'MakeRoom', 'PitchShifter', 'BassEnhancer808', 'TransientDesigner', 'DeEsser', 'Pedalboard', 'HalfTime', 'Limiter', 'Clipper', 'RhythmFX', 'Scratcher', 'Maximizer', 'Imager'].includes(effect.type);

            PanelContent = usesV2Container ? (
              // v2.0: Plugin has its own container
              <Suspense fallback={<div className="p-4">Loading UI...</div>}>
                <PluginUIComponent
                  trackId={track.id}
                  effect={effect}
                  effectNode={effectNode}
                  onChange={handlePluginChange}
                  definition={definition}
                />
              </Suspense>
            ) : (
              // v1.0: Wrap with PluginContainer
              <PluginContainer trackId={track.id} effect={effect} definition={definition}>
                <Suspense fallback={<div className="p-4">Loading UI...</div>}>
                  <PluginUIComponent
                    trackId={track.id}
                    effect={effect}
                    effectNode={effectNode}
                    onChange={handlePluginChange}
                    definition={definition}
                  />
                </Suspense>
              </PluginContainer>
            );

          } else {
            const PanelComponent = panelRegistry[panel.id];
            if (!panelDef || !PanelComponent) return null;

            // Sample Editor: Pass editingInstrument (can be null for audio clip mode)
            if (panel.id === 'sample-editor') {
              componentProps.instrument = editingInstrument;
            }

            if (panel.id === 'piano-roll') {
              componentProps.instrument = pianoRollInstrument;
            }

            if (panel.id === 'instrument-editor-forgesynth') {
              componentProps.instrument = editingInstrument;
            }

            PanelContent = (
              <Suspense fallback={<span role="status">{t('project.loading')}</span>}>
                <PanelComponent {...componentProps} />
              </Suspense>
            );
          }

          const shown = fitToWorkspace(panel.position, panel.size || panelDef.initialSize, workspace);

          return (
            <DraggableWindow
              key={panel.id}
              id={panel.id}
              title={panel.type === 'plugin' ? panel.title : panelTitle(panel, t)}
              icon={panelIcon(panel.id)}
              position={isMobile ? { x: 0, y: 0 } : shown.position}
              zIndex={baseZIndex + panelLayer(panelsState, panel.id)}
              isActive={active === panel.id}
              onPositionChange={(newPos) => !isMobile && updatePanelState(panel.id, { position: newPos })}
              onSizeChange={(newSize) => !isMobile && updatePanelState(panel.id, { size: newSize })}
              onFocus={() => bringPanelToFront(panel.id)}
              onClose={() => closePanel(panel.id)}
              onMinimize={() => handleMinimize(panel.id, panel.title)}
              onMaximize={isMobile ? undefined : () => handleMaximize(panel.id)}
              isMaximized={isMaximized}
              size={isMaximized ? { width: '100%', height: '100%' } : shown.size}
              minSize={isMaximized ? { width: 0, height: 0 } : panelDef?.minSize}
              frameless={panelDef?.frameless}
              onContextMenu={(e) => e.preventDefault()}
              // ✅ MOBILE: Disable dragging on mobile
              draggable={!isMobile}
              resizable={!isMobile}
            >
              {PanelContent}
            </DraggableWindow>
          );
        })}
      </div>

      {isCoProducerOpen && (
        <>
          {/* Mobile Backdrop for CoProducer */}
          {isMobile && (
            <div
              style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 199 }}
              onClick={() => usePanelsStore.getState().toggleCoProducer()}
            />
          )}
          <div style={{
            width: isMobile ? '85%' : rightSidebarWidth,
            maxWidth: isMobile ? '350px' : 'none',
            position: isMobile ? 'absolute' : 'relative',
            right: isMobile ? 0 : 'auto',
            flexShrink: 0,
            height: '100%',
            zIndex: isMobile ? 200 : 'auto',
            background: 'var(--zenith-bg-secondary)',
            boxShadow: isMobile ? '-4px 0 12px rgba(0,0,0,0.5)' : 'none'
          }}>
            {!isMobile && (
              <div
                onMouseDown={handleMouseDownRight}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: -4,
                  width: 8,
                  height: '100%',
                  cursor: CURSORS.resizeCol,
                  zIndex: 100,
                  background: isResizingRight ? 'rgba(255,255,255,0.1)' : 'transparent',
                }}
                className="hover:bg-white/5 transition-colors"
              />
            )}
            <CoProducerPanel />
          </div>
        </>
      )}

      {/* Audio Recording Panel */}
      {isAudioRecordingOpen && (
        <div style={{
          position: 'fixed',
          top: '80px',
          right: '20px',
          zIndex: 1000
        }}>
          <AudioRecordingPanel
            isOpen={isAudioRecordingOpen}
            onClose={() => setIsAudioRecordingOpen(false)}
          />
        </div>
      )}
    </div>

  );
}

export default WorkspacePanel;
