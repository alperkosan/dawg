/**
 * Projects Vault Page — Nocturnal Underground Studio Session Manager
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../store/useAuthStore';
import { useLocale } from '../store/useLocaleStore';
import { projectService } from '../services/projectService';
import { apiClient } from '../services/api.js';
import ConfirmationModal from '../components/common/ConfirmationModal';
import DawgLogo from '../components/common/DawgLogo';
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
  CheckCircle2,
} from 'lucide-react';
import './ProjectsPage.css';

export default function ProjectsPage() {
  const navigate = useNavigate();
  const { user, isAuthenticated, isGuest } = useAuthStore();
  const { locale, t } = useLocale();
  const [projects, setProjects] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [visibilityFilter, setVisibilityFilter] = useState('all'); // 'all' | 'public' | 'private'
  const [selectedProject, setSelectedProject] = useState(null);
  const [selectedProjects, setSelectedProjects] = useState(new Set());
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [publishProgress, setPublishProgress] = useState({ progress: 0, status: '', error: null });
  const [copiedShareUrl, setCopiedShareUrl] = useState(null);

  const [confirmationModal, setConfirmationModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    confirmText: 'Onayla',
    cancelText: 'Vazgeç',
    variant: 'default',
    onConfirm: null,
  });

  const loadProjects = useCallback(async () => {
    if (!user?.id) return;
    setIsLoading(true);
    try {
      const response = await projectService.listProjects({
        limit: 100,
        sortBy: 'updated_at',
        sortOrder: 'desc',
        userId: user.id,
      });
      setProjects(response.projects || []);
    } catch (error) {
      console.error('Failed to load projects:', error);
      apiClient.showToast(
        locale === 'tr' ? `Projeler yüklenemedi: ${error.message}` : `Failed to load projects: ${error.message}`,
        'error',
        5000
      );
    } finally {
      setIsLoading(false);
    }
  }, [user?.id, locale]);

  useEffect(() => {
    if (isAuthenticated && !isGuest && user?.id) {
      loadProjects();
    } else if (!isAuthenticated || isGuest) {
      navigate('/auth');
    }
  }, [isAuthenticated, isGuest, user?.id, navigate, loadProjects]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects.filter((project) => {
      if (visibilityFilter === 'public' && !project.isPublic) return false;
      if (visibilityFilter === 'private' && project.isPublic) return false;
      if (!q) return true;
      return (
        project.title?.toLowerCase().includes(q) ||
        project.description?.toLowerCase().includes(q) ||
        project.keySignature?.toLowerCase().includes(q) ||
        (project.bpm && String(project.bpm).includes(q))
      );
    });
  }, [projects, searchQuery, visibilityFilter]);

  const publicCount = useMemo(() => projects.filter((p) => p.isPublic).length, [projects]);

  const handleEdit = (project) => {
    setSelectedProject(project);
    setShowEditModal(true);
  };

  const handleDelete = (project) => {
    setSelectedProject(project);
    setShowDeleteModal(true);
  };

  const handleShare = (project) => {
    setSelectedProject(project);
    setShowShareModal(true);
  };

  const handleSaveEdit = async (updates) => {
    try {
      await apiClient.updateProject(selectedProject.id, updates);
      await loadProjects();
      setShowEditModal(false);
      setSelectedProject(null);
      apiClient.showToast(
        locale === 'tr' ? 'Proje güncellendi' : 'Project updated',
        'success',
        3000
      );
    } catch (error) {
      console.error('Failed to update project:', error);
    }
  };

  const handleConfirmDelete = async () => {
    try {
      await projectService.deleteProject(selectedProject.id);
      setSelectedProjects((prev) => {
        const next = new Set(prev);
        next.delete(selectedProject.id);
        return next;
      });
      await loadProjects();
      setShowDeleteModal(false);
      setSelectedProject(null);
      apiClient.showToast(
        locale === 'tr' ? 'Proje silindi' : 'Project deleted',
        'success',
        3000
      );
    } catch (error) {
      console.error('Failed to delete project:', error);
    }
  };

  const handleToggleProjectSelection = (projectId) => {
    setSelectedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  };

  const handleSelectAllProjects = () => {
    if (selectedProjects.size === filteredProjects.length && filteredProjects.length > 0) {
      setSelectedProjects(new Set());
    } else {
      setSelectedProjects(new Set(filteredProjects.map((p) => p.id)));
    }
  };

  const handleDeleteSelectedProjects = () => {
    if (selectedProjects.size === 0) return;
    const idsToDelete = Array.from(selectedProjects);
    const count = idsToDelete.length;

    setConfirmationModal({
      isOpen: true,
      title: t('projects.deleteSelected'),
      message:
        locale === 'tr'
          ? `${count} proje kalıcı olarak silinecek. Bu işlem geri alınamaz.`
          : `Delete ${count} selected project(s)? This action cannot be undone.`,
      confirmText: t('projects.delete'),
      cancelText: t('projects.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        setConfirmationModal((prev) => ({ ...prev, isOpen: false }));
        try {
          await Promise.all(idsToDelete.map((id) => projectService.deleteProject(id)));
          setSelectedProjects(new Set());
          await loadProjects();
          apiClient.showToast(
            locale === 'tr' ? `${count} proje silindi` : `Deleted ${count} project(s)`,
            'success',
            3000
          );
        } catch (error) {
          console.error('Batch delete failed:', error);
        }
      },
    });
  };

  const handlePublishDirectly = useCallback(async (project) => {
    try {
      await apiClient.updateProject(project.id, { isPublic: true });
      await loadProjects();
      setShowPublishModal(false);
      setShowShareModal(false);
      setSelectedProject(null);
      apiClient.showToast(
        locale === 'tr' ? 'Proje Medya akışında yayınlandı' : 'Project published to Media',
        'success',
        3000
      );
    } catch (error) {
      console.error('Direct publish failed:', error);
    }
  }, [loadProjects, locale]);

  const handleTogglePublic = useCallback(async (project) => {
    try {
      if (!project.isPublic) {
        // If preview audio is already ready, publish directly without re-rendering
        if (project.previewAudioStatus === 'ready' && project.previewAudioUrl) {
          await handlePublishDirectly(project);
          return;
        }
        setShowShareModal(false);
        setSelectedProject(project);
        setShowPublishModal(true);
        setPublishProgress({
          progress: 0,
          status: locale === 'tr' ? 'Başlatılıyor…' : 'Starting…',
          error: null,
        });
      } else {
        await apiClient.updateProject(project.id, { isPublic: false });
        await loadProjects();
        apiClient.showToast(
          locale === 'tr' ? 'Proje yayından kaldırıldı' : 'Project unpublished',
          'success',
          3000
        );
      }
    } catch (error) {
      console.error(`Failed to toggle publish for project ${project.id}:`, error);
      apiClient.showToast(
        locale === 'tr' ? `Güncellenemedi: ${error.message}` : `Failed to update: ${error.message}`,
        'error',
        5000
      );
    }
  }, [handlePublishDirectly, loadProjects, locale]);

  const handleCopyShareUrl = async (project) => {
    const shareUrl = `${window.location.origin}/daw?project=${project.id}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedShareUrl(project.id);
      apiClient.showToast(t('projects.copied'), 'success', 2000);
      setTimeout(() => setCopiedShareUrl(null), 2000);
    } catch {
      apiClient.showToast(locale === 'tr' ? 'Kopyalanamadı' : 'Copy failed', 'error', 2000);
    }
  };

  const handleOpenProject = (projectId) => {
    navigate(`/daw?project=${projectId}`);
  };

  const handlePublishWithRender = useCallback(async (project) => {
    try {
      setPublishProgress({ progress: 5, status: locale === 'tr' ? 'Proje yükleniyor…' : 'Loading project…', error: null });

      const { runProjectExportSession } = await import('@/lib/audio/export/ExportSessionManager.js');
      const { exportManager } = await import('@/lib/audio/AudioExportManager.js');
      const { useArrangementStore } = await import('@/store/useArrangementStore');
      const { usePlaybackStore } = await import('@/store/usePlaybackStore');

      setPublishProgress({ progress: 15, status: locale === 'tr' ? 'Proje verileri alınıyor…' : 'Fetching project data…', error: null });
      const projectResponse = await apiClient.getProject(project.id);
      const projectData = projectResponse.project;

      if (!projectData || !projectData.projectData) {
        throw new Error(locale === 'tr' ? 'Proje verisi bulunamadı' : 'Project data not found');
      }

      setPublishProgress({ progress: 25, status: locale === 'tr' ? 'Render ortamı hazırlanıyor…' : 'Preparing export workspace…', error: null });

      const { exportResult, durationBeats, bpm } = await runProjectExportSession(
        projectData.projectData,
        async () => {
          setPublishProgress({ progress: 35, status: locale === 'tr' ? 'Ses motoruna yükleniyor…' : 'Loading audio engine…', error: null });
          await new Promise((resolve) => setTimeout(resolve, 900));

          const arrangementStore = useArrangementStore.getState();
          const playbackStore = usePlaybackStore.getState();
          const bpmValue = playbackStore.bpm || projectData.bpm || 120;

          const clips = arrangementStore.arrangementClips || [];
          let maxEndTime = 0;
          clips.forEach((clip) => {
            maxEndTime = Math.max(maxEndTime, (clip.startTime || 0) + (clip.duration || 0));
          });
          const durationBeatsValue = maxEndTime > 0 ? maxEndTime : 16;

          setPublishProgress({ progress: 50, status: locale === 'tr' ? 'Önizleme sesi işleniyor…' : 'Rendering audio preview…', error: null });
          const exportResultLocal = await exportManager.exportChannels(
            ['master'],
            {
              format: 'wav',
              quality: 'DEMO',
              mode: 'OFFLINE',
              includeEffects: true,
              normalize: true,
              fadeOut: true,
              fadeOutDuration: 0.1,
              stereo: true,
              startTime: 0,
              endTime: durationBeatsValue,
              download: false,
            },
            (_channelId, progress, status) => {
              const mapped = 50 + progress * 0.4;
              setPublishProgress({
                progress: Math.round(mapped),
                status: status || (locale === 'tr' ? 'Render alınıyor…' : 'Rendering…'),
                error: null,
              });
            }
          );

          if (!exportResultLocal || exportResultLocal.length === 0 || !exportResultLocal[0]?.file) {
            throw new Error(locale === 'tr' ? 'Ses çıktısı oluşturulamadı' : 'Export failed - no result');
          }

          return {
            exportResult: exportResultLocal,
            durationBeats: durationBeatsValue,
            bpm: bpmValue,
          };
        },
        { preserveWorkspace: true }
      );

      setPublishProgress({ progress: 90, status: locale === 'tr' ? 'Önizleme yükleniyor…' : 'Uploading preview…', error: null });
      const exportData = exportResult[0].file;
      const audioBlob = exportData?.file || exportData?.blob;
      if (!audioBlob || typeof audioBlob.arrayBuffer !== 'function') {
        throw new Error('Export result missing valid audio Blob');
      }

      const fileSizeMB = audioBlob.size / (1024 * 1024);
      if (fileSizeMB > 4.0) {
        throw new Error(
          locale === 'tr'
            ? `Ses dosyası çok büyük (${fileSizeMB.toFixed(2)} MB). Üst sınır 4 MB.`
            : `Audio file too large (${fileSizeMB.toFixed(2)} MB). Max size is 4 MB.`
        );
      }

      const durationSeconds = (durationBeats / 4) * (60 / bpm);
      const { uploadFile: uploadFileService, UploadType } = await import('@/lib/services/uploadService.js');

      await uploadFileService(audioBlob, {
        type: UploadType.PROJECT_PREVIEW,
        projectId: project.id,
        duration: durationSeconds,
        onProgress: (progress) => {
          setPublishProgress({
            progress: Math.round(90 + progress * 0.05),
            status: locale === 'tr' ? `Yükleniyor… %${Math.round(progress)}` : `Uploading… ${Math.round(progress)}%`,
            error: null,
          });
        },
      });

      setPublishProgress({ progress: 96, status: locale === 'tr' ? 'Yayınlanıyor…' : 'Publishing…', error: null });
      await apiClient.updateProject(project.id, { isPublic: true });

      setPublishProgress({ progress: 100, status: locale === 'tr' ? 'Yayında!' : 'Published!', error: null });
      await loadProjects();

      setTimeout(() => {
        setShowPublishModal(false);
        setSelectedProject(null);
        apiClient.showToast(
          locale === 'tr' ? 'Proje Medya akışında yayınlandı' : 'Project published successfully!',
          'success',
          3000
        );
      }, 900);
    } catch (error) {
      console.error('❌ [PUBLISH] Render/upload failed:', error);
      setPublishProgress({
        progress: 0,
        status: locale === 'tr' ? 'Render tamamlanamadı' : 'Render failed',
        error: error.message || 'Render failed',
      });
    }
  }, [loadProjects, locale]);

  if (!isAuthenticated || isGuest) {
    return null;
  }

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

            <button
              type="button"
              className="projects-page__button projects-page__button--primary"
              onClick={() => navigate('/daw')}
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
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                className={`projects-page__filter-btn ${visibilityFilter === item.id ? 'active' : ''}`}
                onClick={() => setVisibilityFilter(item.id)}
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

            {filteredProjects.length > 0 && (
              <div className="projects-page__toolbar-actions">
                <button
                  type="button"
                  className="projects-page__button"
                  onClick={handleSelectAllProjects}
                >
                  <Check size={14} />
                  <span>
                    {selectedProjects.size === filteredProjects.length
                      ? t('projects.deselectAll')
                      : t('projects.selectAll')}
                  </span>
                </button>
                {selectedProjects.size > 0 && (
                  <button
                    type="button"
                    className="projects-page__button projects-page__button--danger"
                    onClick={handleDeleteSelectedProjects}
                  >
                    <Trash2 size={14} />
                    <span>
                      {t('projects.deleteSelected')} ({selectedProjects.size})
                    </span>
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
        {isLoading ? (
          <div className="projects-page__state">
            <Loader2 size={24} className="spinner" />
            <span>{t('projects.loading')}</span>
          </div>
        ) : filteredProjects.length === 0 ? (
          <div className="projects-page__state">
            {searchQuery || visibilityFilter !== 'all' ? (
              <>
                <Search size={28} />
                <h3>{t('projects.emptySearch')}</h3>
                <p>{t('projects.emptySearchSub')}</p>
                <button
                  type="button"
                  className="projects-page__button"
                  onClick={() => {
                    setSearchQuery('');
                    setVisibilityFilter('all');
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
                  onClick={() => navigate('/daw')}
                >
                  <span>{t('projects.goStudio')}</span>
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="projects-page__grid">
            {filteredProjects.map((project) => {
              const isSelected = selectedProjects.has(project.id);
              const dateStr = project.updatedAt
                ? new Date(project.updatedAt).toLocaleDateString(locale === 'tr' ? 'tr-TR' : 'en-US', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })
                : '';

              return (
                <article
                  key={project.id}
                  className={`projects-page__card ${isSelected ? 'projects-page__card--selected' : ''}`}
                >
                  <div className="projects-page__card-top">
                    <label className="projects-page__checkbox-label">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleToggleProjectSelection(project.id)}
                        onClick={(e) => e.stopPropagation()}
                        className="projects-page__checkbox-input"
                      />
                      <span className="projects-page__checkbox-custom" />
                    </label>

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
                          {project.previewAudioStatus === 'rendering' && t('projects.previewRendering')}
                          {project.previewAudioStatus === 'failed' && t('projects.previewFailed')}
                          {project.previewAudioStatus === 'pending' && t('projects.previewPending')}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="projects-page__card-body">
                    <h3 className="projects-page__card-title">
                      {project.title || t('projects.untitled')}
                    </h3>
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
                      <span className="projects-page__chip">{project.keySignature}</span>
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
                  </div>

                  <div className="projects-page__card-actions">
                    <button
                      type="button"
                      className="projects-page__action-btn projects-page__action-btn--primary"
                      onClick={() => handleOpenProject(project.id)}
                    >
                      <ExternalLink size={13} />
                      <span>{t('projects.open')}</span>
                    </button>
                    <button
                      type="button"
                      className="projects-page__action-btn"
                      onClick={() => handleEdit(project)}
                      title={t('projects.edit')}
                    >
                      <Edit size={13} />
                    </button>
                    <button
                      type="button"
                      className="projects-page__action-btn"
                      onClick={() => handleShare(project)}
                      title={t('projects.share')}
                    >
                      <Share2 size={13} />
                    </button>
                    <button
                      type="button"
                      className={`projects-page__action-btn ${project.isPublic ? 'projects-page__action-btn--active' : ''}`}
                      onClick={() => handleTogglePublic(project)}
                      title={project.isPublic ? t('projects.unpublish') : t('projects.publish')}
                    >
                      {project.isPublic ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                    <button
                      type="button"
                      className="projects-page__action-btn projects-page__action-btn--danger"
                      onClick={() => handleDelete(project)}
                      title={t('projects.delete')}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
      </div>

      {/* Edit Modal */}
      {showEditModal && selectedProject && (
        <EditProjectModal
          project={selectedProject}
          onClose={() => {
            setShowEditModal(false);
            setSelectedProject(null);
          }}
          onSave={handleSaveEdit}
          t={t}
        />
      )}

      {/* Delete Modal */}
      {showDeleteModal && selectedProject && (
        <DeleteProjectModal
          project={selectedProject}
          onClose={() => {
            setShowDeleteModal(false);
            setSelectedProject(null);
          }}
          onConfirm={handleConfirmDelete}
          locale={locale}
          t={t}
        />
      )}

      {/* Share Modal */}
      {showShareModal && selectedProject && (
        <ShareProjectModal
          project={selectedProject}
          onClose={() => {
            setShowShareModal(false);
            setSelectedProject(null);
          }}
          onCopyUrl={handleCopyShareUrl}
          onTogglePublic={handleTogglePublic}
          onRefresh={loadProjects}
          copiedShareUrl={copiedShareUrl}
          t={t}
        />
      )}

      {/* Publish Modal */}
      {showPublishModal && selectedProject && (
        <PublishModal
          project={selectedProject}
          progress={publishProgress}
          onClose={() => {
            setShowPublishModal(false);
            setSelectedProject(null);
            setPublishProgress({ progress: 0, status: '', error: null });
          }}
          onPublish={handlePublishWithRender}
          onPublishDirect={() => handlePublishDirectly(selectedProject)}
          locale={locale}
          t={t}
        />
      )}

      <ConfirmationModal
        isOpen={confirmationModal.isOpen}
        title={confirmationModal.title}
        message={confirmationModal.message}
        confirmText={confirmationModal.confirmText}
        cancelText={confirmationModal.cancelText}
        variant={confirmationModal.variant}
        onConfirm={() => {
          if (confirmationModal.onConfirm) {
            confirmationModal.onConfirm();
          }
          setConfirmationModal((prev) => ({ ...prev, isOpen: false }));
        }}
        onCancel={() => setConfirmationModal((prev) => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
}

function EditProjectModal({ project, onClose, onSave, t }) {
  const [formData, setFormData] = useState({
    title: project.title || '',
    description: project.description || '',
    bpm: project.bpm || '',
    keySignature: project.keySignature || '',
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!formData.title.trim()) {
      apiClient.showToast(`${t('projects.fieldTitle')} zorunludur`, 'warning', 3000);
      return;
    }

    onSave({
      title: formData.title.trim(),
      description: formData.description.trim() || undefined,
      bpm: formData.bpm ? parseInt(formData.bpm, 10) : undefined,
      keySignature: formData.keySignature.trim() || undefined,
    });
  };

  return (
    <div className="projects-modal-overlay" onClick={onClose}>
      <div className="projects-modal" onClick={(e) => e.stopPropagation()}>
        <div className="projects-modal__header">
          <h2>{t('projects.editTitle')}</h2>
          <button type="button" className="projects-modal__close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <form className="projects-modal__form" onSubmit={handleSubmit}>
          <div className="projects-modal__field">
            <label>{t('projects.fieldTitle')} *</label>
            <input
              type="text"
              value={formData.title}
              onChange={(e) => setFormData({ ...formData, title: e.target.value })}
              required
              maxLength={255}
            />
          </div>
          <div className="projects-modal__field">
            <label>{t('projects.fieldDesc')}</label>
            <textarea
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              rows={3}
              maxLength={5000}
            />
          </div>
          <div className="projects-modal__row">
            <div className="projects-modal__field">
              <label>{t('projects.fieldBpm')}</label>
              <input
                type="number"
                min="1"
                max="300"
                value={formData.bpm}
                onChange={(e) => setFormData({ ...formData, bpm: e.target.value })}
              />
            </div>
            <div className="projects-modal__field">
              <label>{t('projects.fieldKey')}</label>
              <input
                type="text"
                value={formData.keySignature}
                onChange={(e) => setFormData({ ...formData, keySignature: e.target.value })}
                placeholder="F Minor, Am, C#m…"
              />
            </div>
          </div>
          <div className="projects-modal__actions">
            <button type="button" className="projects-page__button" onClick={onClose}>
              {t('projects.cancel')}
            </button>
            <button type="submit" className="projects-page__button projects-page__button--primary">
              {t('projects.save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function DeleteProjectModal({ project, onClose, onConfirm, locale, t }) {
  return (
    <div className="projects-modal-overlay" onClick={onClose}>
      <div className="projects-modal" onClick={(e) => e.stopPropagation()}>
        <div className="projects-modal__header">
          <h2>{t('projects.deleteTitle')}</h2>
          <button type="button" className="projects-modal__close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="projects-modal__body">
          <p>
            {locale === 'tr' ? (
              <>
                <strong>&ldquo;{project.title || t('projects.untitled')}&rdquo;</strong> projesini silmek istediğine emin misin?
              </>
            ) : (
              <>
                Delete <strong>&ldquo;{project.title || t('projects.untitled')}&rdquo;</strong>?
              </>
            )}
          </p>
          <p className="projects-modal__warning">{t('projects.deleteWarning')}</p>
        </div>
        <div className="projects-modal__actions">
          <button type="button" className="projects-page__button" onClick={onClose}>
            {t('projects.cancel')}
          </button>
          <button type="button" className="projects-page__button projects-page__button--danger" onClick={onConfirm}>
            {t('projects.delete')}
          </button>
        </div>
      </div>
    </div>
  );
}

function PublishModal({ project, progress, onClose, onPublish, onPublishDirect, locale, t }) {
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
    <div className="projects-modal-overlay" onClick={isComplete || hasError ? onClose : undefined}>
      <div className="projects-modal" onClick={(e) => e.stopPropagation()}>
        <div className="projects-modal__header">
          <h2>{t('projects.publishingTitle')}</h2>
          {(isComplete || hasError) && (
            <button type="button" className="projects-modal__close" onClick={onClose}>
              <X size={16} />
            </button>
          )}
        </div>
        <div className="projects-modal__body">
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
      </div>
    </div>
  );
}

function ShareProjectModal({ project, onClose, onCopyUrl, onTogglePublic, onRefresh, copiedShareUrl, t }) {
  const [isUnlisted, setIsUnlisted] = useState(Boolean(project.isUnlisted));
  const [isUpdating, setIsUpdating] = useState(false);
  const shareUrl = `${window.location.origin}/daw?project=${project.id}`;

  const handleToggleUnlisted = async () => {
    setIsUpdating(true);
    try {
      const next = !isUnlisted;
      await apiClient.updateProject(project.id, { isUnlisted: next });
      setIsUnlisted(next);
      await onRefresh();
    } catch (error) {
      console.error('Failed to update unlisted:', error);
    } finally {
      setIsUpdating(false);
    }
  };

  return (
    <div className="projects-modal-overlay" onClick={onClose}>
      <div className="projects-modal" onClick={(e) => e.stopPropagation()}>
        <div className="projects-modal__header">
          <h2>{t('projects.shareTitle')}</h2>
          <button type="button" className="projects-modal__close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="projects-modal__body">
          <div className="projects-modal__share-url">
            <input type="text" value={shareUrl} readOnly className="projects-modal__url-input" />
            <button
              type="button"
              className="projects-page__button projects-page__button--primary"
              onClick={() => onCopyUrl(project)}
            >
              {copiedShareUrl === project.id ? (
                <>
                  <Check size={14} />
                  <span>{t('projects.copied')}</span>
                </>
              ) : (
                <>
                  <Copy size={14} />
                  <span>{t('projects.copy')}</span>
                </>
              )}
            </button>
          </div>

          <div className="projects-modal__share-options">
            <label className="projects-modal__checkbox">
              <input
                type="checkbox"
                checked={Boolean(project.isPublic)}
                disabled={isUpdating}
                onChange={() => onTogglePublic(project)}
              />
              <div>
                <strong>{t('projects.publishMedia')}</strong>
                <p>{t('projects.publishMediaDesc')}</p>
              </div>
            </label>

            <label className="projects-modal__checkbox">
              <input
                type="checkbox"
                checked={isUnlisted}
                disabled={isUpdating}
                onChange={handleToggleUnlisted}
              />
              <div>
                <strong>{t('projects.unlistedLabel')}</strong>
                <p>{t('projects.unlistedDesc')}</p>
              </div>
            </label>
          </div>
        </div>
        <div className="projects-modal__actions">
          <button type="button" className="projects-page__button" onClick={onClose}>
            {t('projects.close')}
          </button>
        </div>
      </div>
    </div>
  );
}
