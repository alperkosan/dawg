import { useState, useRef, useCallback, useEffect } from 'react';
import { useSearchParams, useLocation } from 'react-router-dom';
import { useAuthStore } from '../store/useAuthStore';
import { usePlaybackStore } from '../store/usePlaybackStore';
import { useToast } from '../providers/ToastProvider';
import { projectService } from '../services/projectService';
import { failureReason, MAX_PROJECT_SIZE } from '../services/api.js';
import { formatBytes, fullness } from '../lib/utils/formatBytes';
import { createPreviewUpdater } from '../lib/project/previewUpdater';
import { createChangeTracker, projectFingerprint } from '../lib/project/changeTracker';
import { soundsUnderWay, storeClipSounds } from '@/lib/project/clipSounds';
import { enqueueSave, savesDone, setUnsavedWork } from '../lib/project/pendingSaves';
import { ProjectSerializer } from '../lib/project/ProjectSerializer';
import { translate, useLocale, useLocaleStore } from '../store/useLocaleStore';
import { protectCurrentProject, useSessions } from '../features/sessions/useSessions';
import { NEW_PROJECT } from './useOpenStudio';

const AUTOSAVE_MS = 30000;
/** After the user's last action, before looking whether it changed the project */
const SETTLE_MS = 700;

const showInAddress = (projectId) => {
    const address = new URL(window.location.href);
    if (address.searchParams.get('project') === projectId) return;
    address.searchParams.set('project', projectId);
    window.history.replaceState({}, '', address.toString());
};

const whenStopped = () =>
    new Promise((resolve) => {
        if (!usePlaybackStore.getState().isPlaying) return resolve();
        const stop = usePlaybackStore.subscribe((state) => {
            if (state.isPlaying) return;
            stop();
            resolve();
        });
    });

async function renderSong() {
    const { exportManager } = await import('../lib/audio/AudioExportManager.js');
    return exportManager.exportSong();
}

async function uploadPreview(projectId, { file, duration }) {
    const { uploadFile, UploadType } = await import('../lib/services/uploadService.js');
    await uploadFile(file, { type: UploadType.PROJECT_PREVIEW, projectId, duration });
}

export function useProjectManager(engineStatus) {
    const [searchParams] = useSearchParams();
    const roomId = searchParams.get('session');
    const { key: visit } = useLocation();
    const { showToast } = useToast();
    const { isGuest, isAuthenticated, user } = useAuthStore();
    const { t } = useLocale();

    // UI State managed by Project Manager
    const [showLoginPrompt, setShowLoginPrompt] = useState(false);
    const [showProjectTitleModal, setShowProjectTitleModal] = useState(false);

    // Project State
    const [currentProjectId, setCurrentProjectId] = useState(null);
    const [currentProjectTitle, setCurrentProjectTitle] = useState('Untitled Project');
    // Set while somebody else's project is open that the user may look at but not save
    const [foreignProject, setForeignProject] = useState(null);
    const [saveConflict, setSaveConflict] = useState(false);
    const [showCopyPrompt, setShowCopyPrompt] = useState(false);
    const [showLeavePrompt, setShowLeavePrompt] = useState(false);
    const [templateInitialized, setTemplateInitialized] = useState(false);
    const [isLoadingProject, setIsLoadingProject] = useState(false);
    const [projectLoadAttempted, setProjectLoadAttempted] = useState(false);
    const [saveStatus, setSaveStatus] = useState('saved');
    const [lastSavedAt, setLastSavedAt] = useState(null);

    // The same as the state above, for saves that run outside a render
    const projectIdRef = useRef(null);
    const titleRef = useRef('Untitled Project');
    const isForeignRef = useRef(false);
    // A queue entry keeps the revision of its own editor session. Read its value
    // when the request starts, after the previous save has advanced it.
    const revisionRef = useRef({ version: undefined, conflict: false });
    const saveStatusRef = useRef(saveStatus);
    saveStatusRef.current = saveStatus;
    const savesUnderWayRef = useRef(0);
    const deletedRef = useRef(new Set());
    const leaveAnswerRef = useRef(null); // whoever waits for the user's answer
    const givenUpRef = useRef(null); // the session whose unsaved changes the user leaves behind
    const lossToldRef = useRef(null); // the session whose lost project the user already knows about
    const sizeToldRef = useRef(null); // the session whose user knows that the project is nearly full
    const trackerRef = useRef(null);
    trackerRef.current ||= createChangeTracker(() => `${titleRef.current}\n${projectFingerprint()}`);
    const tracker = trackerRef.current;

    // SessionRuntime owns a separate draft. The normal project tracker must
    // remain closed so neither autosave nor route cleanup can write that draft.
    useEffect(() => {
        if (roomId) return;
        return protectCurrentProject(() => !loadInFlightRef.current && !isLoadingProject && !tracker.changed());
    }, [roomId, isLoadingProject, tracker]);

    const authSessionRef = useRef(null);
    const loadInFlightRef = useRef(false);
    // Request lifetime starts before the server answers. The existing workspace
    // stays playable until a successful, still-current request replaces it.
    const openingRef = useRef(null);
    const beginOpening = useCallback(() => {
        openingRef.current?.abort();
        openingRef.current = new AbortController();
        return openingRef.current.signal;
    }, []);

    const toastRef = useRef(null);
    toastRef.current = (key, type, duration) => showToast(t(key), type, duration);
    const previewUpdaterRef = useRef(null);
    previewUpdaterRef.current ||= createPreviewUpdater({
        whenStopped,
        render: renderSong,
        upload: uploadPreview,
        onState: (state, error) => {
            if (error) console.error('❌ Published audio could not be updated:', error);
            if (state === 'updating') toastRef.current('project.previewUpdating', 'info');
            if (state === 'done') toastRef.current('project.previewUpdated', 'success');
            if (state === 'failed') toastRef.current('project.previewFailed', 'error', 8000);
        },
    });

    const nameProject = useCallback((id, title) => {
        deletedRef.current.delete(id); // taken back from the trash, and open again
        projectIdRef.current = id;
        titleRef.current = title || 'Untitled Project';
        setCurrentProjectId(id);
        setCurrentProjectTitle(titleRef.current);
    }, []);

    /** Notes whose project is open now; every way to open one goes through here. */
    const projectOpened = useCallback((project) => {
        previewUpdaterRef.current.cancel();
        setShowCopyPrompt(false);
        revisionRef.current = { version: project?.version, conflict: false };
        setSaveConflict(false);
        isForeignRef.current = project?.canEdit === false;
        setForeignProject(
            project && project.canEdit === false
                ? {
                    author: project.author?.displayName || '',
                    description: project.description || undefined,
                    keySignature: project.keySignature || undefined,
                }
                : null
        );
    }, []);

    useEffect(() => () => previewUpdaterRef.current.cancel(), []);

    // ---------------------------------------------------------------------------
    // 1. Workspace Actions
    // ---------------------------------------------------------------------------

    const resetWorkspaceState = useCallback((reason = 'auth-change') => {
        openingRef.current?.abort();
        console.log(`🔄 Resetting workspace state due to ${reason}`);
        setProjectLoadAttempted(false);
        setTemplateInitialized(false);
        tracker.close();
        nameProject(null);
        projectOpened(null);
        setSaveStatus('saved');
        setLastSavedAt(null);
        setIsLoadingProject(false);

        ProjectSerializer.clearAll()
            .catch((error) => console.warn('⚠️ Failed to clear workspace state:', error));
    }, [nameProject, projectOpened, tracker]);

    const prepareEmptyWorkspace = useCallback(
        async () => {
            try {
                setIsLoadingProject(true);
                projectOpened(null);
                tracker.close();
                const template = ProjectSerializer.createEmptyProjectTemplate();
                await ProjectSerializer.openInStudio(template);
                nameProject(null, import.meta.env.DEV ? 'WUNNA Drip — Gunna Type (Dev)' : undefined);
                setTemplateInitialized(true);
                setSaveStatus('saved');
                tracker.open();
            } catch (error) {
                console.error('❌ Failed to prepare empty workspace:', error);
            } finally {
                setIsLoadingProject(false);
            }
        },
        [nameProject, projectOpened, tracker]
    );

    const loadDefaultWorkspace = useCallback(async () => {
        const signal = beginOpening();
        try {
            setIsLoadingProject(true);
            const loadedProject = await projectService.loadOrCreateFirstProject({ signal });
            if (signal.aborted) return;
            if (loadedProject?.id) {
                nameProject(loadedProject.id, loadedProject.title);
                projectOpened(loadedProject);
                tracker.open();
                setTemplateInitialized(true);
                setSaveStatus('saved');
                setLastSavedAt(loadedProject.updatedAt ? new Date(loadedProject.updatedAt) : new Date());
                showInAddress(loadedProject.id);
                return;
            }
            await prepareEmptyWorkspace();
        } catch (error) {
            if (signal.aborted || error.name === 'AbortError') return;
            console.error('❌ Failed to load default workspace:', error);
            await prepareEmptyWorkspace();
        } finally {
            if (!signal.aborted) {
                setIsLoadingProject(false);
            }
        }
    }, [beginOpening, nameProject, prepareEmptyWorkspace, projectOpened, tracker]);

    const answerLeave = useCallback((leave) => {
        setShowLeavePrompt(false);
        leaveAnswerRef.current?.(leave);
        leaveAnswerRef.current = null;
    }, []);

    /**
     * The open project is about to be replaced. When its changes cannot be saved the user decides:
     * nothing is lost unasked, and nobody is locked into a project that does not save.
     * @returns {Promise<boolean>} false: the user stays
     */
    const saveBeforeReplacing = useCallback(async () => {
        await savesDone();
        if (isForeignRef.current || useAuthStore.getState().isGuest || !tracker.changed() || ProjectSerializer.isLost()) return true;
        setIsLoadingProject(false); // the question needs the screen
        const leave = await new Promise((resolve) => {
            leaveAnswerRef.current?.(false);
            leaveAnswerRef.current = resolve;
            setShowLeavePrompt(true);
        });
        if (leave) {
            givenUpRef.current = tracker.session();
            setIsLoadingProject(true);
        }
        return leave;
    }, [tracker]);

    const handleProjectSelect = useCallback(async (projectId, { settled = false } = {}) => {
        const signal = beginOpening();
        try {
            console.log('📂 Loading project:', projectId);
            setIsLoadingProject(true);

            setProjectLoadAttempted(prev => {
                if (!prev) return true;
                return prev;
            });

            if (!settled && !(await saveBeforeReplacing())) return;
            if (signal.aborted) return;
            setTemplateInitialized(false);
            const project = await projectService.loadProject(projectId, {
                signal,
                beforeReplacing: () => {
                    tracker.close();
                    previewUpdaterRef.current.cancel();
                },
            });
            if (signal.aborted) return;
            projectOpened(project);
            nameProject(project.id, project.title);
            tracker.open();
            setTemplateInitialized(true);
            setSaveStatus('saved');
            setLastSavedAt(project.updatedAt ? new Date(project.updatedAt) : new Date());
            showInAddress(projectId);

            console.log('✅ Project loaded:', project.id);
        } catch (error) {
            if (signal.aborted || error.name === 'AbortError') return;
            console.error('❌ Failed to load project:', error);
            // Keep projectLoadAttempted = true to prevent infinite retry loops (which trigger 429 rate limits!)
            if (tracker.isOpen()) setTemplateInitialized(true); // the project from before is still there, whole
            else await prepareEmptyWorkspace();
            throw error;
        } finally {
            if (!signal.aborted) {
                givenUpRef.current = null;
                setIsLoadingProject(false);
            }
        }
    }, [beginOpening, nameProject, prepareEmptyWorkspace, projectOpened, saveBeforeReplacing, tracker]);

    const handleDeleteProject = useCallback(async (projectId) => {
        // In the save queue: a save under way lands first, a later one sees it is gone
        await enqueueSave(async () => {
            await projectService.deleteProject(projectId);
            deletedRef.current.add(projectId);
        });
        if (projectIdRef.current !== projectId) return;
        previewUpdaterRef.current.cancel();
        tracker.close();
        await loadDefaultWorkspace();
    }, [loadDefaultWorkspace, tracker]);

    const handleEditTitle = useCallback(() => {
        setShowProjectTitleModal(true);
    }, []);

    const handleNewProject = useCallback(async () => {
        try {
            console.log('📝 Creating new project...');
            setIsLoadingProject(true);
            if (!(await saveBeforeReplacing())) return;

            const template = ProjectSerializer.createEmptyProjectTemplate({ forceEmpty: true });

            const newProject = await projectService.createProject({
                title: 'Untitled Project',
                ...template,
            }, { suppressToasts: true });

            if (!newProject || !newProject.id) {
                throw new Error('Failed to create project: No project ID returned');
            }

            console.log('✅ New project created:', newProject.id);
            await handleProjectSelect(newProject.id, { settled: true });
        } catch (error) {
            console.error('❌ Failed to create new project:', error);
            showToast(`${translate('project.createFailed')}: ${failureReason(error)}`, 'error', 6000);
            givenUpRef.current = null;
            setIsLoadingProject(false);
        }
    }, [handleProjectSelect, saveBeforeReplacing, showToast]);

    /** Said once while a project is open, before it grows too large to be saved at all. */
    const warnOfSize = useCallback((session, bytes) => {
        if (!bytes || fullness(bytes, MAX_PROJECT_SIZE) === 'roomy' || sizeToldRef.current === session) return;
        sizeToldRef.current = session;
        const { locale } = useLocaleStore.getState();
        showToast(translate('project.nearlyFull', {
            size: formatBytes(bytes, locale), limit: formatBytes(MAX_PROJECT_SIZE, locale),
        }), 'warning', 12000);
    }, [showToast]);

    const saveChangesRef = useRef(null);
    /** Sounds that only this browser has become files; then the project is told where they are. */
    const keepClipSounds = useCallback(async (again, stillOpen) => {
        const { told, failed } = await storeClipSounds({ again });
        if (!stillOpen()) return;
        if (failed.length) showToast(translate('project.clipSoundsNotStored', { names: failed.join(', ') }), 'warning', 12000);
        if (told) saveChangesRef.current({ suppressToasts: true });
    }, [showToast]);

    /** Stores what the studio holds at this moment, after the saves that are still under way. */
    const save = useCallback((isAutoSave, { suppressToasts = false } = {}) => {
        const session = tracker.session();
        const revision = revisionRef.current;
        const stillOpen = () => tracker.session() === session && revisionRef.current === revision;
        if (revision.conflict) {
            if (!isAutoSave) setShowCopyPrompt(true);
            return Promise.resolve();
        }
        const contents = `${titleRef.current}\n${projectFingerprint()}`;
        const playback = usePlaybackStore.getState();
        const projectData = {
            title: titleRef.current,
            bpm: playback.bpm || 120,
            timeSignature: playback.timeSignature || '4/4',
            keySignature: playback.keySignature,
            ...ProjectSerializer.serializeCurrentState(),
        };
        // The saved project is the only one left: keep it
        if (ProjectSerializer.isLost(projectData)) {
            setSaveStatus('error');
            if (!isAutoSave || lossToldRef.current !== session) toastRef.current('project.lost', 'error', 15000);
            lossToldRef.current = session;
            return Promise.resolve();
        }
        let projectId = projectIdRef.current;
        if (!isAutoSave) setSaveStatus('saving');
        savesUnderWayRef.current++;

        return enqueueSave(async () => {
            try {
                // The save before this one may have been the project's first
                if (!projectId && stillOpen()) projectId = projectIdRef.current;
                // Queued while its project was being deleted
                if (revision.conflict || deletedRef.current.has(projectId)) return;
                let project;
                if (projectId) {
                    project = (await projectService.saveProject(projectId, projectData, { suppressToasts: true }, revision.version))?.project;
                } else {
                    project = await projectService.createProject(projectData, { suppressToasts: true });
                    projectId = project.id;
                    if (stillOpen()) {
                        projectIdRef.current = projectId;
                        setCurrentProjectId(projectId);
                        showInAddress(projectId);
                    }
                }
                if (Number.isInteger(project?.version)) revision.version = project.version;
                if (!isAutoSave) showToast(translate('project.saved'), 'success');
                if (!stillOpen()) return;
                warnOfSize(session, project?.dataBytes);

                tracker.markSaved(session, contents);
                setSaveStatus(tracker.changed() ? 'unsaved' : 'saved');
                setLastSavedAt(new Date());
                // Files belong to whoever sends them, and only the owner's are heard by everybody in the project
                if (project && project.userId === useAuthStore.getState().user?.id) keepClipSounds(!isAutoSave, stillOpen);
                // Listeners hear the published audio. It follows the saves the user makes,
                // not every half finished idea that is saved on the way.
                if (!isAutoSave && project?.isPublic && project.userId === useAuthStore.getState().user?.id) {
                    previewUpdaterRef.current.request(projectId);
                }
            } catch (error) {
                console.error(`❌ Failed to ${isAutoSave ? 'auto-' : ''}save project:`, error);
                if (stillOpen()) setSaveStatus('error');
                if (error.code === 'PROJECT_VERSION_CONFLICT') {
                    revision.conflict = true;
                    if (stillOpen()) {
                        previewUpdaterRef.current.cancel();
                        setSaveConflict(true);
                        setShowCopyPrompt(true);
                    }
                    return;
                }
                if (!suppressToasts) showToast(`${translate('project.saveFailed')}: ${failureReason(error)}`, 'error', 8000);
            } finally {
                savesUnderWayRef.current--;
            }
        });
    }, [showToast, tracker, keepClipSounds, warnOfSize]);

    const handleSave = useCallback(async () => {
        if (roomId) return useSessions.getState().saveDraft();
        if (isGuest) return setShowLoginPrompt(true);
        if (!tracker.isOpen()) return; // still loading: there is no whole project to save
        if (isForeignRef.current) return setShowCopyPrompt(true);
        await save(false);
    }, [roomId, isGuest, save, tracker]);

    const handleTitleSave = useCallback(async (newTitle) => {
        titleRef.current = newTitle;
        setCurrentProjectTitle(newTitle);
        setSaveStatus('unsaved');
        if (projectIdRef.current) await handleSave();
    }, [handleSave]);

    /** Saves what is not saved yet, without the user asking for it. */
    const saveChanges = useCallback((options) => {
        const { isGuest: guest, isAuthenticated: signedIn } = useAuthStore.getState();
        if (guest || !signedIn || isForeignRef.current || !tracker.changed()) return;
        if (givenUpRef.current !== null && givenUpRef.current === tracker.session()) return;
        save(true, options);
    }, [save, tracker]);

    /** Somebody else's project: keep it, with the changes, as a project of the user. */
    const handleSaveCopy = useCallback(async () => {
        setShowCopyPrompt(false);
        setSaveStatus('saving');
        const session = tracker.session();
        const contents = projectFingerprint();
        const playback = usePlaybackStore.getState();
        const projectData = {
            description: foreignProject?.description,
            keySignature: foreignProject?.keySignature,
            bpm: playback.bpm || 120,
            timeSignature: playback.timeSignature || '4/4',
            ...ProjectSerializer.serializeCurrentState(),
        };
        try {
            if (ProjectSerializer.isLost(projectData)) {
                toastRef.current('project.lost', 'error', 15000);
                setSaveStatus('error');
                return;
            }
            const copy = revisionRef.current.conflict
                ? await projectService.createProject({
                    ...projectData, title: (titleRef.current.slice(0, 244) + ' ' + t('project.copySuffix')).trim(),
                    isPublic: false, isUnlisted: false,
                })
                : await projectService.saveAsCopy(currentProjectId, projectData);
            showToast(t('project.copySaved'), 'success');
            if (tracker.session() !== session) return;
            projectOpened(copy);
            nameProject(copy.id, copy.title);
            showInAddress(copy.id);
            tracker.markSaved(session, `${titleRef.current}\n${contents}`);
            setSaveStatus(tracker.changed() ? 'unsaved' : 'saved');
            setLastSavedAt(new Date());
        } catch (error) {
            console.error('❌ Failed to save a copy:', error);
            if (tracker.session() === session) setSaveStatus('error');
        }
    }, [currentProjectId, foreignProject, nameProject, projectOpened, showToast, t, tracker]);

    // ---------------------------------------------------------------------------
    // 2. Effects & Listeners
    // ---------------------------------------------------------------------------

    /** The user is at the door: what the studio opens with is asked for already. */
    const prepareOpening = useCallback(() => {
        const projectId = searchParams.get('project');
        if (roomId || !isAuthenticated || projectId === NEW_PROJECT) return;
        projectService.prepareProject(projectId);
    }, [roomId, isAuthenticated, searchParams]);
    useEffect(() => {
        if (engineStatus === 'idle') prepareOpening();
    }, [engineStatus, prepareOpening]);

    // Handle Default/URL Project Loading (guarded by ref lock so failed loads NEVER loop!)
    useEffect(() => {
        if (roomId) return;
        if (engineStatus === 'ready' && !templateInitialized && !projectLoadAttempted && !isLoadingProject && !loadInFlightRef.current) {
            loadInFlightRef.current = true;

            // ✅ CASE 1: Guest User - Always load empty workspace
            if (isGuest) {
                console.log('👤 Guest user detected - initializing empty workspace');
                setProjectLoadAttempted(true);
                prepareEmptyWorkspace()
                    .finally(() => { loadInFlightRef.current = false; });
                return;
            }

            // ✅ CASE 2: Authenticated User - Load project from URL or Default
            if (isAuthenticated) {
                const loadProjectFromUrlOrDefault = async () => {
                    try {
                        setProjectLoadAttempted(true);
                        const projectIdFromUrl = searchParams.get('project');

                        if (projectIdFromUrl === NEW_PROJECT) {
                            await handleNewProject();
                            if (!tracker.isOpen()) await prepareEmptyWorkspace();
                            return;
                        }

                        if (projectIdFromUrl && projectIdFromUrl !== currentProjectId) {
                            console.log('📂 Loading project from URL:', projectIdFromUrl);
                            await handleProjectSelect(projectIdFromUrl);
                            return;
                        }

                        await loadDefaultWorkspace();
                    } catch (error) {
                        console.error('❌ Failed to load project:', error);
                        // Fallback cleanly to empty workspace ONCE without resetting projectLoadAttempted!
                        if (!tracker.isOpen()) await prepareEmptyWorkspace();
                    } finally {
                        loadInFlightRef.current = false;
                    }
                };
                loadProjectFromUrlOrDefault();
            } else {
                loadInFlightRef.current = false;
            }
        }
    }, [roomId, engineStatus, isAuthenticated, isGuest, templateInitialized, projectLoadAttempted, isLoadingProject, currentProjectId, searchParams, handleProjectSelect, handleNewProject, loadDefaultWorkspace, prepareEmptyWorkspace, tracker]);

    // A link followed inside the open studio, such as a song in its media panel
    const openedVisitRef = useRef(visit);
    useEffect(() => {
        if (roomId || openedVisitRef.current === visit) return;
        openedVisitRef.current = visit;
        const linked = searchParams.get('project');
        if (!linked || linked === projectIdRef.current || !tracker.isOpen()) return;
        handleProjectSelect(linked).catch(() => toastRef.current('project.openFailed', 'error'));
    }, [roomId, visit, searchParams, handleProjectSelect, tracker]);

    // Auth/Session Management
    useEffect(() => {
        const authKey = isGuest ? 'guest' : (user?.id ? `user:${user.id}` : 'user');
        const prevAuthKey = authSessionRef.current;

        if (prevAuthKey === null) {
            authSessionRef.current = authKey;
            return;
        }
        if (prevAuthKey === authKey) return;

        authSessionRef.current = authKey;
        const wasGuest = prevAuthKey === 'guest';
        const isNowGuest = authKey === 'guest';
        const prevUserId = prevAuthKey?.startsWith('user:') ? prevAuthKey.split(':')[1] : null;
        const nextUserId = authKey?.startsWith('user:') ? authKey.split(':')[1] : null;

        if (!wasGuest && isNowGuest) {
            resetWorkspaceState('logout');
            return;
        }
        if (!wasGuest && !isNowGuest && prevUserId !== nextUserId) {
            resetWorkspaceState('account-switch');
            return;
        }
        if (wasGuest && !isNowGuest) {
            const urlProjectId = searchParams.get('project');
            if (urlProjectId && urlProjectId !== currentProjectId && engineStatus === 'ready') {
                handleProjectSelect(urlProjectId).catch(() => {});
                return;
            }
            // What the guest made is unsaved work of the new member from here on
            if (tracker.changed()) setSaveStatus('unsaved');
            return;
        }
    }, [isGuest, isAuthenticated, user, resetWorkspaceState, currentProjectId, searchParams, engineStatus, handleProjectSelect, tracker]);

    // Notice changes: the first look is before the user's action, the next ones after it
    useEffect(() => {
        let timer = null;
        const before = () => tracker.userActs();
        const after = () => {
            clearTimeout(timer);
            timer = setTimeout(() => {
                if (saveStatusRef.current === 'saved' && tracker.changed()) setSaveStatus('unsaved');
            }, SETTLE_MS);
        };
        const listen = (types, listener) => types.map((type) => {
            window.addEventListener(type, listener, { capture: true, passive: true });
            return () => window.removeEventListener(type, listener, { capture: true });
        });
        const stop = [
            ...listen(['pointerdown', 'keydown', 'wheel', 'drop'], before),
            ...listen(['pointerup', 'keyup', 'wheel', 'drop', 'change'], after),
        ];
        return () => {
            clearTimeout(timer);
            stop.forEach((off) => off());
        };
    }, [tracker]);

    // Auto-Save
    useEffect(() => {
        const timer = setInterval(() => {
            // The header says when it fails, a message every half minute would only be in the way
            if (!savesUnderWayRef.current) saveChanges({ suppressToasts: true });
        }, AUTOSAVE_MS);
        return () => clearInterval(timer);
    }, [saveChanges]);

    // Another page of the site, another project, signing out: nothing asks there, so it is saved
    saveChangesRef.current = saveChanges;
    useEffect(() => {
        const leave = () => saveChangesRef.current();
        setUnsavedWork(leave);
        return () => {
            leave();
            setUnsavedWork(null);
            tracker.close();
            // The other pages have no button to stop it
            const { isPlaying, handleStop } = usePlaybackStore.getState();
            if (isPlaying) handleStop();
        };
    }, [tracker]);

    // Before Unload
    useEffect(() => {
        const handleBeforeUnload = (e) => {
            if (isGuest || !(tracker.changed() || soundsUnderWay()) || ProjectSerializer.isLost()) return;
            e.preventDefault();
            e.returnValue = ''; // the browser shows its own text
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, [isGuest, tracker]);

    // Ctrl+S is in App.jsx with the other shortcuts

    // From the moment the engine runs until there is a project, also in the frames between the two
    const isOpening = isLoadingProject || (!roomId && engineStatus === 'ready' && !templateInitialized && !projectLoadAttempted && (isGuest || isAuthenticated));

    return {
        // State
        isOpening,
        prepareOpening,
        currentProjectId,
        currentProjectTitle,
        isLoadingProject,
        saveStatus,
        lastSavedAt,
        showLoginPrompt,
        showProjectTitleModal,
        foreignProject,
        saveConflict,
        showCopyPrompt,
        showLeavePrompt,

        // Actions
        handleProjectSelect,
        handleNewProject,
        handleDeleteProject,
        handleSave,
        handleSaveCopy,
        answerLeave,
        handleEditTitle,
        handleTitleSave,

        // Setters (for UI that needs to toggle modals)
        setShowLoginPrompt,
        setShowProjectTitleModal,
        setShowCopyPrompt
    };
}
