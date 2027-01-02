/**
 * Projects Vault Page — Nocturnal Underground Studio Session Manager
 */

import React, { useState, useEffect, useCallback, useId, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../store/useAuthStore';
import { useLocale } from '../store/useLocaleStore';
import { NEW_PROJECT, useOpenStudio } from '../hooks/useOpenStudio';
import { projectService } from '../services/projectService';
import { apiClient, failureReason } from '../services/api.js';
import { savesDone } from '../lib/project/pendingSaves';
import ConfirmationModal from '../components/common/ConfirmationModal';
import DawgLogo from '../components/common/DawgLogo';
import StorageMeter from '../components/common/StorageMeter';
import { formatBytes, fullness } from '../lib/utils/formatBytes';
import {
  FolderOpen,
  Edit,
  Trash2,
  Share2,
  Eye,
  EyeOff,
  Search,
  Music,
  Calendar,
  Loader2,
  Copy,
  Check,
  X,
  Plus,
  Headphones,
  Heart,
  ExternalLink,
  AlertCircle,
  RefreshCw,
  RotateCcw,
  HardDrive,
  CheckCircle2,
} from 'lucide-react';
import CollabCredits from '../features/media_panel/components/User/CollabCredits';
import { matchesCollaborator } from '../lib/project/collaborators';
import './ProjectsPage.css';

// MAX_PREVIEW_SIZE in server/src/services/chunkedUpload.ts
const MAX_PREVIEW_MB = 100;

const QUIET = { suppressToasts: true };
const UNDO_MS = 10_000;

export default function ProjectsPage() {
  const navigate = useNavigate();
  const openStudio = useOpenStudio();
  const { user, isAuthenticated, isGuest } = useAuthStore();
  const { locale, t } = useLocale();
  const [projects, setProjects] = useState([]);
  const [trash, setTrash] = useState(null); // null: not asked for yet
  const [maxDataBytes, setMaxDataBytes] = useState(null);
  const [quota, setQuota] = useState(null);
  const [loading, setLoading] = useState('loading'); // 'loading' | 'ready' | 'failed', of the list on screen
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [picked, setPicked] = useState(new Set());
  // One window at a time: { kind: 'edit' | 'share' | 'publish', id } or { kind: 'trash' | 'purge', projects, busy, error }
  const [dialog, setDialog] = useState(null);
  const [busyIds, setBusyIds] = useState(new Set()); // cards whose button waits for the server
  const [publishProgress, setPublishProgress] = useState({ progress: 0, status: '', error: null });
  const [copiedShareUrl, setCopiedShareUrl] = useState(null);
  const inTrash = filter === 'trash';
  const newestLoad = useRef(0);

  const closeDialog = useCallback(() => setDialog(null), []);
  const nameOf = (project) => project.title || t('projects.untitled');

  /** @param {boolean} [quietly] The list stays on screen while a fresh one is on its way */
  const loadList = useCallback(async (which, quietly = false) => {
    if (!user?.id) return;
    const load = ++newestLoad.current;
    if (!quietly) setLoading('loading');
    try {
      await savesDone(); // the studio the user has just left still saves
      const answer = await projectService.listAllProjects(
        which === 'trash' ? { deleted: true } : { userId: user.id, sortBy: 'updated_at', sortOrder: 'desc' }, QUIET);
      if (load !== newestLoad.current) return;
      (which === 'trash' ? setTrash : setProjects)(answer.projects);
      setMaxDataBytes(answer.maxDataBytes ?? null);
      setLoading('ready');
    } catch (error) {
      if (load !== newestLoad.current) return;
      if (quietly) apiClient.showToast(`${t('projects.loadFailed')}: ${failureReason(error)}`, 'error', 6000);
      else setLoading('failed');
    }
  }, [user?.id, t]);

  const signedIn = isAuthenticated && !isGuest && Boolean(user?.id);
  useEffect(() => {
    if (!isAuthenticated || isGuest) navigate('/auth');
  }, [isAuthenticated, isGuest, navigate]);
  useEffect(() => {
    if (signedIn) loadList(inTrash ? 'trash' : 'projects');
    // Another language is no reason to load again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, user?.id, inTrash]);
  useEffect(() => {
    if (signedIn) apiClient.getStorageQuota(QUIET).then(setQuota, () => {}); // the page does without it
  }, [signedIn, user?.id]);

  const shown = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase(locale);
    const has = (text) => text?.toLocaleLowerCase(locale).includes(q);
    return (inTrash ? trash || [] : projects).filter((project) => {
      if (filter === 'public' && !project.isPublic) return false;
      if (filter === 'private' && project.isPublic) return false;
      if (filter === 'collab' && !project.collaborators?.length) return false;
      return !q || matchesCollaborator(project, q) || has(project.title) || has(project.description)
        || has(project.keySignature) || (project.bpm && String(project.bpm).includes(q));
    });
  }, [projects, trash, inTrash, searchQuery, filter, locale]);

  // Only what is on screen: a project hidden by a search must not be deleted along with the others
  const selected = useMemo(() => shown.filter((project) => picked.has(project.id)), [shown, picked]);
  const allSelected = shown.length > 0 && selected.length === shown.length;
  const publicCount = useMemo(() => projects.filter((p) => p.isPublic).length, [projects]);

  const showFilter = (id) => {
    setFilter(id);
    if ((id === 'trash') !== inTrash) setPicked(new Set());
  };
  const togglePicked = (id) => setPicked((prev) => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const toggleAll = () => setPicked(allSelected ? new Set() : new Set(shown.map((p) => p.id)));

  /** What the server answered takes the place of the project in the list. */
  const replaceProject = useCallback((changed) => {
    setProjects((list) => list.map((p) => (p.id === changed.id ? { ...p, ...changed } : p)));
  }, []);

  const change = useCallback(async (id, updates) => {
    await savesDone();
    const { project } = await apiClient.updateProject(id, updates, QUIET);
    replaceProject(project);
  }, [replaceProject]);

  /** For buttons on a card: the card waits, and a failure is said in the corner. */
  const changeFromCard = useCallback(async (id, updates, done) => {
    setBusyIds((ids) => new Set(ids).add(id));
    try {
      await change(id, updates);
      apiClient.showToast(t(done), 'success', 3000);
      return true;
    } catch (error) {
      apiClient.showToast(`${t('projects.updateFailed')}: ${failureReason(error)}`, 'error', 6000);
      return false;
    } finally {
      setBusyIds((ids) => { const rest = new Set(ids); rest.delete(id); return rest; });
    }
  }, [change, t]);

  /** Tells in one message how many it was, and in a second one only what did not work. */
  const report = (names, { done, failed }, [one, many], action) => {
    if (done.length) {
      const text = done.length === 1 ? t(one, { name: names.get(done[0]) }) : t(many, { n: done.length });
      apiClient.showToast(text, 'success', action ? UNDO_MS : 4000, action);
    }
    if (failed.length) {
      const reason = failureReason(failed[0].code === 'SESSION_ACTIVE' ? failed[0] : { status: 404 });
      apiClient.showToast(t('projects.someFailed', { n: failed.length, reason }), 'warning', 8000);
    }
  };

  const restore = async (list) => {
    const ids = list.map((p) => p.id);
    setBusyIds((prev) => new Set([...prev, ...ids]));
    try {
      const result = await apiClient.changeProjects('restore', ids);
      setTrash((left) => left?.filter((p) => !result.done.includes(p.id)) ?? null);
      report(new Map(list.map((p) => [p.id, nameOf(p)])), { ...result, failed: [] }, ['projects.restoredOne', 'projects.restoredMany']);
      setPicked(new Set());
      return true;
    } catch (error) {
      apiClient.showToast(`${t('projects.restoreFailed')}: ${failureReason(error)}`, 'error', 6000);
      return false;
    } finally {
      setBusyIds((prev) => new Set([...prev].filter((id) => !ids.includes(id))));
    }
  };

  /** Both ways to delete, one project or a hundred: one request, and the window stays until it is through. */
  const confirmDelete = async () => {
    const { kind, projects: doomed } = dialog;
    setDialog((d) => ({ ...d, busy: true, error: null }));
    try {
      await savesDone(); // or a late save meets a project that is gone
      const result = await apiClient.changeProjects(kind, doomed.map((p) => p.id));
      const gone = new Set(result.done);
      (kind === 'purge' ? setTrash : setProjects)((list) => list.filter((p) => !gone.has(p.id)));
      setPicked(new Set(result.failed.map(({ id }) => id)));
      setDialog(null);
      const undone = doomed.filter((p) => gone.has(p.id));
      report(new Map(doomed.map((p) => [p.id, nameOf(p)])), result, ['projects.deletedOne', 'projects.deletedMany'],
        kind === 'trash' ? {
          label: t('projects.undo'),
          onClick: async () => {
            apiClient.showToast(t('projects.restoring'), 'info', 3000);
            if (await restore(undone) && onPage.current) loadList('projects', true);
          },
        } : undefined);
      if (result.failed.length) loadList(inTrash ? 'trash' : 'projects', true);
    } catch (error) {
      setDialog((d) => d && { ...d, busy: false, error: `${t('project.deleteFailed')}: ${failureReason(error)}` });
      // Without an answer nobody knows what was done
      if (!error.status) loadList(inTrash ? 'trash' : 'projects', true);
    }
  };
  const onPage = useRef(true);
  useEffect(() => { onPage.current = true; return () => { onPage.current = false; }; }, []);

  const handleSaveEdit = async (updates) => {
    await change(dialog.id, updates);
    setDialog(null);
    apiClient.showToast(t('projects.updated'), 'success', 3000);
  };

  const handlePublishDirectly = useCallback(async (project) => {
    if (await changeFromCard(project.id, { isPublic: true }, 'projects.published')) closeDialog();
  }, [changeFromCard, closeDialog]);

  /** Opens the publish window, which renders the song, sends it and publishes the project. */
  const startPublishing = useCallback((project) => {
    setPublishProgress({ progress: 0, status: locale === 'tr' ? 'Başlatılıyor…' : 'Starting…', error: null });
    setDialog({ kind: 'publish', id: project.id });
  }, [locale]);

  const handleTogglePublic = useCallback((project) => {
    if (project.isPublic) return changeFromCard(project.id, { isPublic: false }, 'projects.unpublished');
    // With its audio ready there is nothing to render
    if (project.previewAudioStatus === 'ready' && project.previewAudioUrl) return handlePublishDirectly(project);
    return startPublishing(project);
  }, [changeFromCard, handlePublishDirectly, startPublishing]);

  const handleCopyShareUrl = async (project) => {
    try {
      await navigator.clipboard.writeText(shareUrlOf(project));
      setCopiedShareUrl(project.id);
      setTimeout(() => setCopiedShareUrl(null), 2000);
    } catch {
      apiClient.showToast(t('projects.copyFailed'), 'error', 3000);
    }
  };

  const handlePublishWithRender = useCallback(async (project) => {
    try {
      setPublishProgress({ progress: 5, status: locale === 'tr' ? 'Proje yükleniyor…' : 'Loading project…', error: null });

      const { runProjectExportSession } = await import('@/lib/audio/export/ExportSessionManager.js');
      const { exportManager } = await import('@/lib/audio/AudioExportManager.js');

      setPublishProgress({ progress: 15, status: locale === 'tr' ? 'Proje verileri alınıyor…' : 'Fetching project data…', error: null });
      await savesDone();
      const projectResponse = await apiClient.getProject(project.id, QUIET);
      const projectData = projectResponse.project;

      if (!projectData || !projectData.projectData) {
        throw new Error(locale === 'tr' ? 'Proje verisi bulunamadı' : 'Project data not found');
      }

      setPublishProgress({ progress: 25, status: locale === 'tr' ? 'Render ortamı hazırlanıyor…' : 'Preparing export workspace…', error: null });

      const { file: audioBlob, duration } = await runProjectExportSession(
        projectData.projectData,
        async () => {
          setPublishProgress({ progress: 35, status: locale === 'tr' ? 'Ses motoruna yükleniyor…' : 'Loading audio engine…', error: null });
          await new Promise((resolve) => setTimeout(resolve, 900));

          setPublishProgress({ progress: 50, status: locale === 'tr' ? 'Önizleme sesi işleniyor…' : 'Rendering audio preview…', error: null });
          return exportManager.exportSong();
        },
        { preserveWorkspace: true }
      );

      setPublishProgress({ progress: 90, status: locale === 'tr' ? 'Önizleme yükleniyor…' : 'Uploading preview…', error: null });
      const fileSizeMB = audioBlob.size / (1024 * 1024);
      if (fileSizeMB > MAX_PREVIEW_MB) {
        throw new Error(
          locale === 'tr'
            ? `Ses dosyası çok büyük (${fileSizeMB.toFixed(2)} MB). Üst sınır ${MAX_PREVIEW_MB} MB.`
            : `Audio file too large (${fileSizeMB.toFixed(2)} MB). Max size is ${MAX_PREVIEW_MB} MB.`
        );
      }

      const { uploadFile: uploadFileService, UploadType } = await import('@/lib/services/uploadService.js');

      await uploadFileService(audioBlob, {
        type: UploadType.PROJECT_PREVIEW,
        projectId: project.id,
        duration,
        onProgress: (progress) => {
          setPublishProgress({
            progress: Math.round(90 + progress * 0.05),
            status: locale === 'tr' ? `Yükleniyor… %${Math.round(progress)}` : `Uploading… ${Math.round(progress)}%`,
            error: null,
          });
        },
      });

      setPublishProgress({ progress: 96, status: locale === 'tr' ? 'Yayınlanıyor…' : 'Publishing…', error: null });
      const { project: published } = await apiClient.updateProject(project.id, { isPublic: true }, QUIET);
      replaceProject(published);

      setPublishProgress({ progress: 100, status: locale === 'tr' ? 'Yayında!' : 'Published!', error: null });
      setTimeout(() => setDialog((d) => (d?.kind === 'publish' && d.id === project.id ? null : d)), 1200);
    } catch (error) {
      console.error('❌ [PUBLISH] Render/upload failed:', error);
      setPublishProgress({
        progress: 0,
        status: locale === 'tr' ? 'Render tamamlanamadı' : 'Render failed',
        error: error.status || error.code || error instanceof TypeError ? failureReason(error) : error.message || 'Render failed',
      });
    }
  }, [replaceProject, locale]);

  if (!isAuthenticated || isGuest) {
    return null;
  }

  const open = dialog?.id && projects.find((p) => p.id === dialog.id);
  const doomed = dialog?.projects;
  const doomedPublic = doomed?.filter((p) => p.isPublic).length;

  return (
    <div className="projects-page">
      {/* Nocturnal Vault Header */}
      <header className="projects-page__header">
        <div className="projects-page__header-inner">
          <div className="projects-page__brand">
            <div className="projects-page__logo-box">
              <DawgLogo size={26} variant="icon" />
            </div>
            <div>
              <div className="projects-page__eyebrow">
                <span className="projects-page__rec-dot" aria-hidden="true" />
                <span>{t('projects.eyebrow')}</span>
              </div>
              <div className="projects-page__title-row">
                <h1 className="projects-page__title">{t('projects.title')}</h1>
                <span className="projects-page__subtitle">{t('projects.subtitle')}</span>
              </div>
            </div>
          </div>

          <div className="projects-page__header-right">
            <div className="projects-page__kpi-strip">
              <div className="projects-page__kpi">
                <strong>{projects.length}</strong>
                <span>{t('projects.totalCount')}</span>
              </div>
              <div className="projects-page__kpi projects-page__kpi--accent">
                <strong>{publicCount}</strong>
                <span>{t('projects.publicCount')}</span>
              </div>
            </div>

            {quota && (
              <StorageMeter className="projects-page__storage" label={t('storage.sounds')}
                used={Number(quota.used_bytes)} limit={Number(quota.quota_bytes)} />
            )}

            <button
              type="button"
              className="projects-page__button projects-page__button--primary"
              onClick={() => openStudio(NEW_PROJECT)}
            >
              <Plus size={15} />
              <span>{t('projects.newProject')}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Filter & Search Toolbar */}
      <div className="projects-page__bar">
        <div className="projects-page__bar-inner">
          <div className="projects-page__filters" role="group">
            {[
              { id: 'all', label: t('projects.filterAll') },
              { id: 'public', label: t('projects.filterPublic') },
              { id: 'private', label: t('projects.filterPrivate') },
              { id: 'collab', label: 'Collab' },
              { id: 'trash', label: t('projects.trash') },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                className={`projects-page__filter-btn ${filter === item.id ? 'active' : ''}`}
                aria-pressed={filter === item.id}
                onClick={() => showFilter(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="projects-page__tools">
            <div className="projects-page__search">
              <Search size={14} className="projects-page__search-icon" />
              <input
                type="text"
                placeholder={t('projects.searchPlaceholder')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="projects-page__search-clear"
                  onClick={() => setSearchQuery('')}
                >
                  <X size={13} />
                </button>
              )}
            </div>

            {shown.length > 0 && loading === 'ready' && (
              <div className="projects-page__toolbar-actions">
                <button type="button" className="projects-page__button" onClick={toggleAll}>
                  <Check size={14} />
                  <span>{t(allSelected ? 'projects.deselectAll' : 'projects.selectAll')}</span>
                </button>
                {selected.length > 0 && inTrash && (
                  <button type="button" className="projects-page__button" disabled={selected.some((p) => busyIds.has(p.id))}
                    onClick={() => restore(selected)}>
                    <RotateCcw size={14} />
                    <span>{t('projects.restoreSelected')} ({selected.length})</span>
                  </button>
                )}
                {selected.length > 0 && (
                  <button type="button" className="projects-page__button projects-page__button--danger"
                    onClick={() => setDialog({ kind: inTrash ? 'purge' : 'trash', projects: selected })}>
                    <Trash2 size={14} />
                    <span>{t(inTrash ? 'projects.purge' : 'projects.deleteSelected')} ({selected.length})</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="projects-page__scroll">
      <main className="projects-page__content">
        {inTrash && <p className="projects-page__hint">{t('projects.trashHint')}</p>}
        {loading === 'loading' ? (
          <div className="projects-page__state" role="status">
            <Loader2 size={24} className="spinner" />
            <span>{t('projects.loading')}</span>
          </div>
        ) : loading === 'failed' ? (
          <div className="projects-page__state" role="alert">
            <AlertCircle size={28} />
            <h3>{t('projects.loadFailed')}</h3>
            <button type="button" className="projects-page__button" onClick={() => loadList(inTrash ? 'trash' : 'projects')}>
              {t('projects.retry')}
            </button>
          </div>
        ) : shown.length === 0 && inTrash && !searchQuery ? (
          <div className="projects-page__state">
            <Trash2 size={28} />
            <h3>{t('projects.trashEmpty')}</h3>
          </div>
        ) : shown.length === 0 ? (
          <div className="projects-page__state">
            {searchQuery || filter !== 'all' ? (
              <>
                <Search size={28} />
                <h3>{t('projects.emptySearch')}</h3>
                <p>{t('projects.emptySearchSub')}</p>
                <button
                  type="button"
                  className="projects-page__button"
                  onClick={() => {
                    setSearchQuery('');
                    setFilter('all');
                  }}
                >
                  {t('projects.filterAll')}
                </button>
              </>
            ) : (
              <>
                <Music size={28} />
                <h3>{t('projects.emptyTitle')}</h3>
                <p>{t('projects.emptySub')}</p>
                <button
                  type="button"
                  className="projects-page__button projects-page__button--primary"
                  onClick={() => openStudio()}
                >
                  <span>{t('projects.goStudio')}</span>
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="projects-page__grid">
            {shown.map((project) => {
              const isSelected = picked.has(project.id);
              const isBusy = busyIds.has(project.id);
              const date = inTrash ? project.deletedAt : project.updatedAt;
              const dateStr = date
                ? new Date(date).toLocaleDateString(locale === 'tr' ? 'tr-TR' : 'en-US', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })
                : '';

              return (
                <article
                  key={project.id}
                  className={`projects-page__card ${isSelected ? 'projects-page__card--selected' : ''}`}
                  aria-busy={isBusy}
                >
                  <div className="projects-page__card-top">
                    <label className="projects-page__checkbox-label">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => togglePicked(project.id)}
                        aria-label={t('projects.select', { name: nameOf(project) })}
                        onClick={(e) => e.stopPropagation()}
                        className="projects-page__checkbox-input"
                      />
                      <span className="projects-page__checkbox-custom" />
                    </label>

                    {!inTrash && (
                      <div className="projects-page__card-badges">
                        <span
                          className={`projects-page__badge ${
                            project.isPublic ? 'projects-page__badge--public' : 'projects-page__badge--private'
                          }`}
                        >
                          {project.isPublic ? <Eye size={11} /> : <EyeOff size={11} />}
                          <span>{project.isPublic ? t('projects.public') : t('projects.private')}</span>
                        </span>

                        {project.isUnlisted && (
                          <span className="projects-page__badge projects-page__badge--unlisted">
                            {t('projects.unlisted')}
                          </span>
                        )}

                        {project.isPublic && project.previewAudioStatus && (
                          <span className={`projects-page__badge projects-page__badge--status-${project.previewAudioStatus}`}>
                            {project.previewAudioStatus === 'ready' && t('projects.previewReady')}
                            {project.previewAudioStatus === 'outdated' && t('projects.previewOutdated')}
                            {project.previewAudioStatus === 'rendering' && t('projects.previewRendering')}
                            {project.previewAudioStatus === 'failed' && t('projects.previewFailed')}
                            {project.previewAudioStatus === 'pending' && t('projects.previewPending')}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="projects-page__card-body">
                    <h3 className="projects-page__card-title">
                      {nameOf(project)}
                    </h3>
                    <CollabCredits collaborators={project.collaborators} />
                    {project.description && (
                      <p className="projects-page__card-description">{project.description}</p>
                    )}
                  </div>

                  <div className="projects-page__card-meta">
                    {project.bpm && (
                      <span className="projects-page__chip projects-page__chip--accent">
                        {project.bpm} BPM
                      </span>
                    )}
                    {project.keySignature && (
                      <span className="projects-page__chip projects-page__chip--key">{project.keySignature}</span>
                    )}
                    {dateStr && (
                      <span className="projects-page__meta-date">
                        <Calendar size={11} />
                        <span>{dateStr}</span>
                      </span>
                    )}
                  </div>

                  <div className="projects-page__card-stats">
                    <span>
                      <Headphones size={12} />
                      {project.playCount || 0}
                    </span>
                    <span>
                      <Heart size={12} />
                      {project.likeCount || 0}
                    </span>
                    {project.dataBytes != null && maxDataBytes && fullness(project.dataBytes, maxDataBytes) === 'roomy' && (
                      <span title={t('projects.size', { size: formatBytes(project.dataBytes, locale), limit: formatBytes(maxDataBytes, locale) })}>
                        <HardDrive size={12} />
                        {formatBytes(project.dataBytes, locale)}
                      </span>
                    )}
                  </div>
                  {project.dataBytes != null && maxDataBytes && fullness(project.dataBytes, maxDataBytes) !== 'roomy' && (
                    <ProjectFullness project={project} limit={maxDataBytes} t={t} locale={locale} />
                  )}

                  {inTrash ? (
                    <div className="projects-page__card-actions">
                      <button type="button" className="projects-page__action-btn projects-page__action-btn--primary" disabled={isBusy}
                        onClick={() => restore([project])}>
                        {isBusy ? <Loader2 size={13} className="spinner" /> : <RotateCcw size={13} />}
                        <span>{t(isBusy ? 'projects.restoring' : 'projects.restore')}</span>
                      </button>
                      <button type="button" className="projects-page__action-btn projects-page__action-btn--danger" disabled={isBusy}
                        title={t('projects.purge')} aria-label={t('projects.purge')}
                        onClick={() => setDialog({ kind: 'purge', projects: [project] })}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ) : (
                  <div className="projects-page__card-actions">
                    <button
                      type="button"
                      className="projects-page__action-btn projects-page__action-btn--primary"
                      onClick={() => openStudio(project.id)}
                    >
                      <ExternalLink size={13} />
                      <span>{t('projects.open')}</span>
                    </button>
                    <button
                      type="button"
                      className="projects-page__action-btn"
                      disabled={isBusy}
                      onClick={() => setDialog({ kind: 'edit', id: project.id })}
                      title={t('projects.edit')}
                      aria-label={t('projects.edit')}
                    >
                      <Edit size={13} />
                    </button>
                    <button
                      type="button"
                      className="projects-page__action-btn"
                      onClick={() => setDialog({ kind: 'share', id: project.id })}
                      title={t('projects.share')}
                      aria-label={t('projects.share')}
                    >
                      <Share2 size={13} />
                    </button>
                    {project.isPublic && project.previewAudioStatus === 'outdated' && (
                      <button
                        type="button"
                        className="projects-page__action-btn"
                        onClick={() => startPublishing(project)}
                        title={t('projects.updatePreview')}
                        aria-label={t('projects.updatePreview')}
                      >
                        <RefreshCw size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={`projects-page__action-btn ${project.isPublic ? 'projects-page__action-btn--active' : ''}`}
                      disabled={isBusy}
                      onClick={() => handleTogglePublic(project)}
                      title={project.isPublic ? t('projects.unpublish') : t('projects.publish')}
                      aria-label={project.isPublic ? t('projects.unpublish') : t('projects.publish')}
                    >
                      {isBusy ? <Loader2 size={13} className="spinner" /> : project.isPublic ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                    <button
                      type="button"
                      className="projects-page__action-btn projects-page__action-btn--danger"
                      disabled={isBusy}
                      onClick={() => setDialog({ kind: 'trash', projects: [project] })}
                      title={t('projects.delete')}
                      aria-label={t('projects.delete')}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </main>
      </div>

      {dialog?.kind === 'edit' && open && (
        <EditProjectModal project={open} onClose={closeDialog} onSave={handleSaveEdit} t={t} />
      )}

      {dialog?.kind === 'share' && open && (
        <ShareProjectModal
          project={open}
          busy={busyIds.has(open.id)}
          onClose={closeDialog}
          onCopyUrl={handleCopyShareUrl}
          onTogglePublic={handleTogglePublic}
          onToggleUnlisted={(project) => changeFromCard(project.id, { isUnlisted: !project.isUnlisted }, 'projects.updated')}
          copiedShareUrl={copiedShareUrl}
          t={t}
        />
      )}

      {dialog?.kind === 'publish' && open && (
        <PublishModal
          project={open}
          progress={publishProgress}
          onClose={closeDialog}
          onPublish={handlePublishWithRender}
          onPublishDirect={() => handlePublishDirectly(open)}
          busy={busyIds.has(open.id)}
          locale={locale}
          t={t}
        />
      )}

      <ConfirmationModal
        isOpen={Boolean(doomed)}
        variant="danger"
        title={t(dialog?.kind === 'purge' ? 'projects.purgeTitle' : doomed?.length > 1 ? 'projects.deleteSelected' : 'projects.deleteTitle')}
        message={doomed && (
          <>
            <p>
              {doomed.length === 1
                ? t(dialog.kind === 'purge' ? 'projects.purgeOne' : 'projects.deleteOneText', { name: nameOf(doomed[0]) })
                : t(dialog.kind === 'purge' ? 'projects.purgeMany' : 'projects.deleteManyText', { n: doomed.length })}
            </p>
            {dialog.kind === 'trash' && doomedPublic > 0 && (
              <p>{doomed.length === 1 ? t('project.deletePublic') : t('projects.deletePublished', { n: doomedPublic })}</p>
            )}
          </>
        )}
        busy={dialog?.busy}
        busyText={doomed?.length > 1 ? t('projects.deletingMany', { n: doomed.length }) : t('project.deleting')}
        error={dialog?.error}
        confirmText={t(dialog?.kind === 'purge' ? 'projects.purge' : 'projects.delete')}
        cancelText={t('projects.cancel')}
        onConfirm={confirmDelete}
        onCancel={closeDialog}
      />
    </div>
  );
}

const shareUrlOf = (project) => `${window.location.origin}/daw?project=${project.id}`;

function ProjectFullness({ project, limit, t, locale }) {
  return (
    <StorageMeter used={project.dataBytes} limit={limit}
      label={t('projects.sizeLabel')}
      note={t('projects.sizeNote', { limit: formatBytes(limit, locale) })} />
  );
}

/** The frame of a window on this page. While `busy` nothing closes it. */
function Window({ title, onClose, busy = false, closable = true, children }) {
  const { t } = useLocale();
  const titleId = useId();
  const frame = useRef(null);
  const canClose = closable && !busy;
  const close = useRef(null);
  close.current = canClose ? onClose : null;

  useEffect(() => {
    const before = document.activeElement;
    if (!frame.current.contains(before)) frame.current.focus();
    const onKey = (e) => { if (e.key === 'Escape') close.current?.(); };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (before?.isConnected) before.focus();
    };
  }, []);

  return (
    // Pressed on the ground, not released there: selecting text in a field may end outside
    <div className="projects-modal-overlay" onPointerDown={(e) => { if (e.target === e.currentTarget) close.current?.(); }}>
      <div className="projects-modal" ref={frame} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-busy={busy} tabIndex={-1}>
        <div className="projects-modal__header">
          <h2 id={titleId}>{title}</h2>
          {closable && (
            <button type="button" className="projects-modal__close" aria-label={t('projects.close')} disabled={busy} onClick={onClose}>
              <X size={16} />
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}

/** The tempo is not here: it belongs to the music and is set in the studio. */
function EditProjectModal({ project, onClose, onSave, t }) {
  const [title, setTitle] = useState(project.title || '');
  const [description, setDescription] = useState(project.description || '');
  const [keySignature, setKeySignature] = useState(project.keySignature || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy || !title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      // null takes them away; left out they would stay as they were
      await onSave({ title: title.trim(), description: description.trim() || null, keySignature: keySignature.trim() || null });
    } catch (failure) {
      setError(`${t('projects.updateFailed')}: ${failureReason(failure)}`);
      setBusy(false);
    }
  };

  return (
    <Window title={t('projects.editTitle')} onClose={onClose} busy={busy}>
      <form className="projects-modal__form" onSubmit={handleSubmit}>
        <label className="projects-modal__field">
          <span>{t('projects.fieldTitle')}</span>
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={255} autoFocus />
        </label>
        <label className="projects-modal__field">
          <span>{t('projects.fieldDesc')}</span>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={5000} />
        </label>
        <label className="projects-modal__field">
          <span>{t('projects.fieldKey')}</span>
          <input type="text" value={keySignature} onChange={(e) => setKeySignature(e.target.value)} placeholder="F Minor, Am, C#m…" maxLength={10} />
        </label>
        {error && <p className="projects-modal__error" role="alert">{error}</p>}
        <div className="projects-modal__actions">
          <button type="button" className="projects-page__button" disabled={busy} onClick={onClose}>{t('projects.cancel')}</button>
          <button type="submit" className="projects-page__button projects-page__button--primary" disabled={busy || !title.trim()}>
            {busy && <Loader2 size={14} className="spinner" />}
            {t(busy ? 'projects.saving' : 'projects.save')}
          </button>
        </div>
      </form>
    </Window>
  );
}

function PublishModal({ project, progress, busy, onClose, onPublish, onPublishDirect, locale, t }) {
  const hasStartedRef = useRef(false);
  const projectIdRef = useRef(null);

  useEffect(() => {
    if (!hasStartedRef.current || projectIdRef.current !== project.id) {
      hasStartedRef.current = true;
      projectIdRef.current = project.id;
      onPublish(project);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  const isComplete = progress.progress === 100;
  const hasError = progress.error !== null;

  const steps =
    locale === 'tr'
      ? ['Proje', 'Motor', 'Veri', 'Render', 'Yükle', 'Yayın']
      : ['Load', 'Engine', 'Data', 'Render', 'Upload', 'Publish'];
  const thresholds = [10, 20, 35, 50, 90, 100];

  return (
    <Window title={t('projects.publishingTitle')} onClose={onClose} busy={busy} closable={isComplete || hasError}>
      <div className="projects-modal__body">
        <CollabCredits collaborators={project.collaborators} />
        <div className="projects-publish-progress">
          <div className="projects-publish-progress__bar">
            <div
              className="projects-publish-progress__fill"
              style={{ width: `${progress.progress}%` }}
            />
          </div>

          <div className="projects-publish-progress__status">
            {hasError ? (
              <span className="projects-publish-progress__error">
                <AlertCircle size={15} />
                <span>{progress.error}</span>
              </span>
            ) : isComplete ? (
              <span className="projects-publish-progress__ok">
                <CheckCircle2 size={15} />
                <span>{progress.status}</span>
              </span>
            ) : (
              <>
                <Loader2 size={15} className="spinner" />
                <span>{progress.status}</span>
              </>
            )}
          </div>

          <div className="projects-publish-progress__steps">
            {steps.map((label, idx) => (
              <div key={label} className={progress.progress >= thresholds[idx] ? 'completed' : ''}>
                <span>{String(idx + 1).padStart(2, '0')}</span>
                <strong>{label}</strong>
              </div>
            ))}
          </div>
        </div>
      </div>
      {(isComplete || hasError) && (
        <div className="projects-modal__actions">
          {hasError && (
            <button
              type="button"
              className="projects-page__button projects-page__button--primary"
              disabled={busy}
              onClick={onPublishDirect}
            >
              {t('projects.publishDirect')}
            </button>
          )}
          <button type="button" className="projects-page__button" onClick={onClose}>
            {hasError ? t('projects.close') : t('projects.done')}
          </button>
        </div>
      )}
    </Window>
  );
}

function ShareProjectModal({ project, busy, onClose, onCopyUrl, onTogglePublic, onToggleUnlisted, copiedShareUrl, t }) {
  const copied = copiedShareUrl === project.id;
  return (
    <Window title={t('projects.shareTitle')} onClose={onClose} busy={busy}>
      <div className="projects-modal__body">
        <CollabCredits collaborators={project.collaborators} />
        <div className="projects-modal__share-url">
          <input type="text" value={shareUrlOf(project)} readOnly className="projects-modal__url-input"
            aria-label={t('projects.share')} onFocus={(e) => e.target.select()} />
          <button type="button" className="projects-page__button projects-page__button--primary" onClick={() => onCopyUrl(project)}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            <span>{t(copied ? 'projects.copied' : 'projects.copy')}</span>
          </button>
        </div>
        {!project.isPublic && !project.isUnlisted && <p className="projects-modal__note">{t('projects.linkPrivate')}</p>}

        <div className="projects-modal__share-options">
          <label className="projects-modal__checkbox">
            <input type="checkbox" checked={Boolean(project.isPublic)} disabled={busy} onChange={() => onTogglePublic(project)} />
            <div>
              <strong>{t('projects.publishMedia')}</strong>
              <p>{t('projects.publishMediaDesc')}</p>
            </div>
          </label>

          <label className="projects-modal__checkbox">
            <input type="checkbox" checked={Boolean(project.isUnlisted)} disabled={busy} onChange={() => onToggleUnlisted(project)} />
            <div>
              <strong>{t('projects.unlistedLabel')}</strong>
              <p>{t('projects.unlistedDesc')}</p>
            </div>
          </label>
        </div>
      </div>
      <div className="projects-modal__actions">
        {busy && <span className="projects-modal__saving" role="status"><Loader2 size={13} className="spinner" /> {t('projects.saving')}</span>}
        <button type="button" className="projects-page__button" disabled={busy} onClick={onClose}>{t('projects.close')}</button>
      </div>
    </Window>
  );
}
