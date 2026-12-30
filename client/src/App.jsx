import React, { useState, useEffect, useLayoutEffect, Suspense, useCallback, lazy, startTransition } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';

// Core Systems
import SessionsUI from './features/sessions/SessionsUI';
import SharedScreen from './features/sessions/SharedScreen';
import { SessionAccount, SessionRuntime } from './features/sessions/SessionRuntime';
import { useSessions } from './features/sessions/useSessions';
import { useSystemBoot } from './hooks/useSystemBoot';
import { useProjectManager } from './hooks/useProjectManager';

// Stores
import { useAuthStore } from './store/useAuthStore';
import { usePanelsStore } from './store/usePanelsStore';
import { useLocale } from './store/useLocaleStore';

// Providers
import { SystemProvider } from './providers/SystemProvider';

// UI Components
import StartupScreen from './components/StartUpScreen';
import LoadingScreen from './components/layout/LoadingScreen';
import TopToolbar from './features/toolbars/TopToolbar';
import WorkspacePanel from './layout/WorkspacePanel';
import { AutomationMenu } from './components/automation/AutomationMenu';
import { CURSORS } from '@/lib/ui/cursorSystem';
import Taskbar from './features/taskbar/Taskbar';
import { PerformanceOverlay } from './components/debug/PerformanceOverlay';
import ApiLogOverlay from './components/debug/ApiLogOverlay';
import { InstrumentPickerWrapper } from './components/InstrumentPickerWrapper';
import AuthScreen from './components/auth/AuthScreen';
import LoginPrompt from './components/common/LoginPrompt';
import ConfirmationModal from './components/common/ConfirmationModal';
import WelcomeScreen from './components/common/WelcomeScreen';
import NavigationHeader from './components/layout/NavigationHeader';
import ProjectTitleModal from './components/common/ProjectTitleModal';

// Styles
import './components/common/WelcomeScreen.css';
import './components/common/QuickAuthModal.css';
import './components/media/MediaApp.css';

// Keep each export dialog mounted after its first use to preserve the settings
// and progress when it is hidden during a render.
function ExportDialog({ panel: Panel, isOpen, onClose }) {
  const [opened, setOpened] = useState(false);
  useEffect(() => { if (isOpen) setOpened(true); }, [isOpen]);
  if (!opened && !isOpen) return null;
  return <Suspense fallback={null}>{React.createElement(Panel, { isOpen, onClose })}</Suspense>;
}

// Lazy Components
const ExportPanel = lazy(() => import('./components/ExportPanel'));
const AudioExportPanel = lazy(() => import('./components/AudioExportPanel'));
const PresetLibraryPanel = lazy(() => import('./features/preset_library/PresetLibraryPanel'));
const PerformanceTestPanel = lazy(() => import('./components/PerformanceTestPanel'));
const AdminPanel = lazy(() => import('./pages/AdminPanel'));
const ProjectsPage = lazy(() => import('./pages/ProjectsPage'));
const MediaPanel = lazy(() => import('./features/media_panel/MediaPanel'));
const RenderPage = lazy(() => import('./pages/RenderPage'));
const TransportDebugPage = lazy(() => import('./pages/TransportDebugPage'));
const AudioPerformanceTest = lazy(() => import('./pages/AudioPerformanceTest'));

// Services
import { authService } from './services/authService';
import ShortcutManager, { SHORTCUT_PRIORITY } from './lib/core/ShortcutManager';
import { setStudioOpening } from './lib/audio/studioOpening.js';

// Development Helpers
if (import.meta.env.DEV) {
  // console.log('🚀 Dev mode active');
}

// DAW Component
function DAWApp() {
  // Ctrl + wheel zooms the timelines; where there is none the browser would zoom the whole studio out of its windows
  useEffect(() => {
    const keep = (e) => { if (e.ctrlKey || e.metaKey) e.preventDefault(); };
    window.addEventListener('wheel', keep, { passive: false });
    return () => window.removeEventListener('wheel', keep);
  }, []);

  const location = useLocation();

  const roomId = new URLSearchParams(location.search).get('session');
  const roomReady = useSessions(s => !roomId || (s.session?.id === roomId && s.ready));

  // ✅ SYSTEM BOOT HOOK
  const { engineStatus, engineError, initializeAudioSystem, audioEngineRef } = useSystemBoot();
  const { t } = useLocale();

  // ✅ PROJECT MANAGER HOOK
  const {
    currentProjectId,
    currentProjectTitle,
    isLoadingProject,
    isOpening,
    prepareOpening,
    saveStatus,
    showLoginPrompt,
    showProjectTitleModal,
    foreignProject,
    saveConflict,
    showCopyPrompt,
    showLeavePrompt,
    answerLeave,
    handleProjectSelect,
    handleNewProject,
    handleDeleteProject,
    handleSave,
    handleSaveCopy,
    handleEditTitle,
    handleTitleSave,
    setShowLoginPrompt,
    setShowProjectTitleModal,
    setShowCopyPrompt
  } = useProjectManager(engineStatus, initializeAudioSystem);

  // Export Panel State (Local UI)
  const [isExportPanelOpen, setIsExportPanelOpen] = useState(false);
  const isAudioExportPanelOpen = usePanelsStore(state => state.isAudioExportPanelOpen);
  const setAudioExportPanelOpen = usePanelsStore(state => state.setAudioExportPanelOpen);
  const isPresetLibraryOpen = usePanelsStore(state => state.isPresetLibraryOpen);
  const isPerformanceTestOpen = usePanelsStore(state => state.isPerformanceTestOpen);
  const setPerformanceTestOpen = usePanelsStore(state => state.setPerformanceTestOpen);

  // Performance test and preset library state subscriptions
  // (No debug logging - production mode)

  // ✅ SHORTCUT SYSTEM INITIALIZATION
  useEffect(() => {
    ShortcutManager.init();

    // Register Global Context (Transport, Save, Export, Window Toggles, Monitors)
    ShortcutManager.registerContext('GLOBAL', SHORTCUT_PRIORITY.GLOBAL, {
      onKeyDown: (e) => {
        const key = e.key?.toLowerCase();

        // Export - Ctrl+E
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && key === 'e') {
          e.preventDefault();
          setIsExportPanelOpen(prev => !prev);
          return true;
        }

        // Save - Ctrl+S
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && key === 's') {
          e.preventDefault();
          handleSave();
          return true;
        }

        // Performance Monitor Overlay - Ctrl+Shift+M
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && key === 'm') {
          e.preventDefault();
          import('./lib/core/EventBus').then(({ default: EventBus }) => {
            EventBus.emit('ui:toggle-performance-overlay');
          });
          return true;
        }

        // Performance Stress Test Panel - Ctrl+Shift+P
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && key === 'p') {
          e.preventDefault();
          setPerformanceTestOpen(prev => !prev);
          return true;
        }

        // Window toggles (FL Studio / DAW standard F-keys)
        if (!e.ctrlKey && !e.metaKey && !e.altKey) {
          const togglePanel = usePanelsStore.getState().togglePanel;
          if (e.key === 'F5') {
            e.preventDefault();
            togglePanel('arrangement-v2');
            return true;
          }
          if (e.key === 'F6') {
            e.preventDefault();
            togglePanel('channel-rack');
            return true;
          }
          if (e.key === 'F7') {
            e.preventDefault();
            togglePanel('piano-roll');
            return true;
          }
          if (e.key === 'F9') {
            e.preventDefault();
            togglePanel('mixer');
            return true;
          }
          if (e.key === 'F10') {
            e.preventDefault();
            togglePanel('audio-quality-settings');
            return true;
          }
          if (e.key === 'F1' || (e.key === '?' && e.shiftKey)) {
            e.preventDefault();
            togglePanel('keybindings');
            return true;
          }
        }

        return false;
      }
    });

    return () => ShortcutManager.unregisterContext('GLOBAL');
  }, [handleSave, setPerformanceTestOpen]);

  // Resume On Return Effect
  useEffect(() => {
    if (location.pathname.startsWith('/daw') && engineStatus === 'ready' && audioEngineRef.current) {
      const resumeAudioContext = async () => {
        const engine = audioEngineRef.current;
        if (engine?.audioContext && engine.audioContext.state === 'suspended') {
          try {
            await engine.audioContext.resume();
            console.log('✅ AudioContext resumed after returning to DAW route');
          } catch (error) {
            console.warn('⚠️ Failed to resume AudioContext:', error);
          }
        }
      };
      resumeAudioContext();
    }
  }, [location.pathname, engineStatus, audioEngineRef]);

  const renderContent = useCallback(() => {
    switch (engineStatus) {
      case 'error':
        return (
          <div
            className="w-screen h-screen flex items-center justify-center"
            style={{
              background: 'var(--zenith-bg-primary, #050507)',
              color: 'var(--zenith-text-primary, #f2efea)',
              padding: '24px',
            }}
          >
            <div
              style={{
                maxWidth: 420,
                width: '100%',
                padding: '28px 24px',
                background: 'var(--zenith-bg-secondary, #0b0b0f)',
                border: '1px solid rgba(217, 70, 47, 0.38)',
                borderRadius: 8,
                textAlign: 'center',
              }}
            >
              <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 10, color: '#f2efea' }}>
                Ses Motoru Başlatılamadı
              </h2>
              <p style={{ fontSize: 13, color: '#9a958d', marginBottom: 20, fontFamily: 'var(--zenith-font-mono)' }}>
                {engineError}
              </p>
              <button
                onClick={initializeAudioSystem}
                style={{
                  background: '#d9462f',
                  color: '#f2efea',
                  border: 'none',
                  padding: '10px 20px',
                  borderRadius: 6,
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: CURSORS.pointer,
                }}
              >
                Tekrar Dene
              </button>
            </div>
          </div>
        );
      case 'ready':
        return (
          <>
            {roomId && <SessionRuntime engineStatus={engineStatus} />}
            {roomId && <SharedScreen />}
            <NavigationHeader
              currentProjectId={currentProjectId}
              currentProjectTitle={currentProjectTitle}
              onProjectSelect={handleProjectSelect}
              onNewProject={handleNewProject}
              onDeleteProject={handleDeleteProject}
              onEditTitle={handleEditTitle}
              onExport={() => setIsExportPanelOpen(true)}
              onSave={() => handleSave()}
              saveStatus={saveStatus}
              foreignAuthor={foreignProject ? foreignProject.author : null}
            />
            {/* Modals outside app container */}
            <ProjectTitleModal
              isOpen={showProjectTitleModal}
              onClose={() => setShowProjectTitleModal(false)}
              currentTitle={currentProjectTitle}
              onSave={handleTitleSave}
            />
            <ConfirmationModal
              isOpen={showCopyPrompt && !showLeavePrompt}
              title={t(saveConflict ? 'project.conflictTitle' : 'project.copyTitle')}
              message={saveConflict ? t('project.conflictMessage') : t('project.copyMessage').replace('{author}', foreignProject?.author || '')}
              confirmText={t('project.copySave')}
              cancelText={t('projects.cancel')}
              onConfirm={handleSaveCopy}
              onCancel={() => setShowCopyPrompt(false)}
            />
            <ConfirmationModal
              isOpen={showLeavePrompt}
              variant="danger"
              title={t('project.leaveTitle')}
              message={t('project.leaveMessage').replace('{name}', currentProjectTitle)}
              confirmText={t('project.leaveConfirm')}
              cancelText={t('project.leaveStay')}
              onConfirm={() => answerLeave(true)}
              onCancel={() => answerLeave(false)}
            />
            <ExportDialog panel={ExportPanel} isOpen={isExportPanelOpen} onClose={() => setIsExportPanelOpen(false)} />
            <ExportDialog panel={AudioExportPanel}
              isOpen={isAudioExportPanelOpen}
              onClose={() => setAudioExportPanelOpen(false)}
            />
            <InstrumentPickerWrapper />
            <LoginPrompt
              isOpen={showLoginPrompt}
              onClose={() => setShowLoginPrompt(false)}
              onLogin={() => setShowLoginPrompt(false)}
            />
            {isPresetLibraryOpen && <Suspense fallback={null}><PresetLibraryPanel /></Suspense>}

            {/* Performance Test Panel - Ctrl+Shift+P */}
            {isPerformanceTestOpen && (
              <div style={{
                position: 'fixed',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                zIndex: 10000,
                background: 'rgba(0, 0, 0, 0.8)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '2rem'
              }}>
                <div style={{
                  width: '100%',
                  maxWidth: '1600px',
                  maxHeight: '90vh',
                  overflow: 'auto',
                  background: '#1a1a2e',
                  borderRadius: '12px',
                  boxShadow: '0 20px 60px rgba(0, 0, 0, 0.5)'
                }}>
                  <Suspense fallback={<span role="status">{t('project.loading')}</span>}>
                    <PerformanceTestPanel
                      audioEngine={audioEngineRef.current}
                      onClose={() => setPerformanceTestOpen(false)}
                    />
                  </Suspense>
                </div>
              </div>
            )}

            <div
              data-session-workspace=""
              className="app-container"
              style={{
                marginTop: 'var(--app-header)',
                height: 'calc(100dvh - var(--app-header))', // ✅ MOBILE FIX: Use dynamic viewport height
                pointerEvents: isLoadingProject ? 'none' : 'auto',
                overflow: 'hidden'
              }}
            >
              <TopToolbar />
              <main className="app-main">
                <Suspense fallback={<div>Yükleniyor...</div>}>
                  <WorkspacePanel />
                  <AutomationMenu />
                </Suspense>
              </main>
              <Taskbar />
              <PerformanceOverlay performanceMonitor={audioEngineRef.current?.performanceMonitor} />
            </div>
          </>
        );
      default:
        return null; // the entrance stands in front
    }
  }, [roomId, engineStatus, engineError, initializeAudioSystem, isExportPanelOpen, isAudioExportPanelOpen, setAudioExportPanelOpen, showLoginPrompt, showProjectTitleModal, handleSave, currentProjectId, handleProjectSelect, handleNewProject, handleDeleteProject, handleEditTitle, isLoadingProject, currentProjectTitle, saveStatus, audioEngineRef, handleTitleSave, setShowLoginPrompt, setShowProjectTitleModal, isPerformanceTestOpen, setPerformanceTestOpen, foreignProject, saveConflict, showCopyPrompt, showLeavePrompt, answerLeave, setShowCopyPrompt, handleSaveCopy, isPresetLibraryOpen, t]);

  // One screen from the door to the studio. Changing projects inside the studio brings it back when that takes a moment.
  const opening = engineStatus !== 'ready' || isOpening || !roomReady;
  const entered = engineStatus !== 'idle';
  useLayoutEffect(() => {
    setStudioOpening(entered && opening);
    return () => setStudioOpening(false);
  }, [entered, opening]);
  const [atDoor, setAtDoor] = useState(true);
  useEffect(() => {
    if (!opening || atDoor) return;
    const timer = setTimeout(() => setAtDoor(true), 400);
    return () => clearTimeout(timer);
  }, [opening, atDoor]);
  const studioOpened = useCallback(() => setAtDoor(false), []);

  return (
    <>
      {renderContent()}
      {atDoor && engineStatus !== 'error' && (
        <StartupScreen onStart={initializeAudioSystem} onApproach={prepareOpening} entered={entered} opening={opening} onOpen={studioOpened} />
      )}
    </>
  );
}

// Media Component
function MediaApp() {
  return (
    <>
      <NavigationHeader />
      <div
        className="media-app"
        style={{
          marginTop: 'var(--app-header)',
          height: 'calc(100dvh - var(--app-header))', // ✅ MOBILE FIX: Use dynamic viewport height
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden'
        }}
      >
        <Suspense fallback={<LoadingScreen />}>
          <MediaPanel />
        </Suspense>
      </div>
    </>
  );
}

// Protected Route
function ProtectedRoute({ children, requireAuth = false }) {
  const { isAuthenticated } = useAuthStore();
  const location = useLocation();

  if (requireAuth && !isAuthenticated) {
    return <Navigate to="/auth" state={{ from: location }} replace />;
  }

  return children;
}

// App Router
function AppRouter() {
  const { isAuthenticated, isGuest } = useAuthStore();
  const [authChecked, setAuthChecked] = useState(false);
  const [showWelcome, setShowWelcome] = useState(false);
  const { pathname, search } = useLocation();

  useEffect(() => {
    authService.checkAuth().then((authenticated) => {
      setAuthChecked(true);
      if (authenticated) {
        try {
          const hasChosen = sessionStorage.getItem('user-has-chosen');
          if (!hasChosen || !JSON.parse(hasChosen)) setShowWelcome(true);
        } catch { setShowWelcome(true); }
      }
    }).catch(() => setAuthChecked(true));
  }, []);

  if (!authChecked) return <LoadingScreen />;

  // A link to a project has already chosen where to go
  const opensProject = pathname === '/daw' && new URLSearchParams(search).has('project');
  if (showWelcome && isAuthenticated && !opensProject) {
    // The router changes the address in a transition. Closing the screen in the same
    // one keeps "/" from rendering first, which would send every choice to the studio.
    return <WelcomeScreen onChoose={() => startTransition(() => setShowWelcome(false))} />;
  }

  return (
    <>
    {isAuthenticated && <><SessionAccount /><SessionsUI /></>}
    <Routes>
      <Route path="/auth" element={
        isAuthenticated ? <Navigate to="/" replace /> :
          <AuthScreen onSuccess={() => {
            const hasChosen = sessionStorage.getItem('user-has-chosen');
            if (!hasChosen) setShowWelcome(true);
            else window.location.href = '/';
          }} onGuest={() => {
            authService.continueAsGuest();
            window.location.href = '/daw';
          }} />
      } />

      <Route path="/welcome" element={
        isAuthenticated ? <WelcomeScreen onChoose={() => setShowWelcome(false)} /> : <Navigate to="/auth" replace />
      } />

      <Route path="/" element={
        isAuthenticated ? (() => {
          const hasChosen = sessionStorage.getItem('user-has-chosen');
          return !hasChosen ? <Navigate to="/welcome" replace /> : <Navigate to="/daw" replace />;
        })() : isGuest ? <Navigate to="/daw" replace /> : <Navigate to="/auth" replace />
      } />

      <Route path="/daw" element={<ProtectedRoute requireAuth={new URLSearchParams(search).has('session')}><DAWApp key={new URLSearchParams(search).get('session') || 'solo'} /></ProtectedRoute>} />
      <Route path="/media" element={<ProtectedRoute><MediaApp /></ProtectedRoute>} />

      <Route path="/admin" element={
        <ProtectedRoute requireAuth={true}>
          <>
            <NavigationHeader />
            <div style={{ marginTop: 'var(--app-header)', height: 'calc(100dvh - var(--app-header))', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <Suspense fallback={<LoadingScreen />}><AdminPanel /></Suspense>
            </div>
          </>
        </ProtectedRoute>
      } />

      <Route path="/projects" element={
        <ProtectedRoute requireAuth={true}>
          <>
            <NavigationHeader />
            <div style={{ marginTop: 'var(--app-header)', height: 'calc(100dvh - var(--app-header))', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <Suspense fallback={<LoadingScreen />}><ProjectsPage /></Suspense>
            </div>
          </>
        </ProtectedRoute>
      } />

      <Route path="/render" element={
        <Suspense fallback={<LoadingScreen />}><RenderPage /></Suspense>
      } />

      <Route path="/transport-debug" element={
        <Suspense fallback={<LoadingScreen />}><TransportDebugPage /></Suspense>
      } />

      <Route path="/performance-test" element={
        <Suspense fallback={<LoadingScreen />}><AudioPerformanceTest /></Suspense>
      } />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </>
  );
}

// Root App Component
function App() {
  return (
    <SystemProvider>
      <BrowserRouter>
        <ApiLogOverlay><AppRouter /></ApiLogOverlay>
      </BrowserRouter>
    </SystemProvider>
  );
}

export default App;