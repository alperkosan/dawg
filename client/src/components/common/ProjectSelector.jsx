/** Name of the open project; opens the list of the user's projects. */
import React, { useState, useRef } from 'react';
import { useAuthStore } from '../../store/useAuthStore';
import { projectService } from '../../services/projectService';
import { apiClient, failureReason } from '../../services/api.js';
import { ChevronDown, Trash2 } from 'lucide-react';
import HeaderMenu from '../layout/HeaderMenu';
import ConfirmationModal from './ConfirmationModal';
import { useToast } from '../../providers/ToastProvider';
import { collaboratorHandles, matchesCollaborator } from '../../lib/project/collaborators';
import { useLocale } from '../../store/useLocaleStore';

export default function ProjectSelector({ currentProjectId, title, onProjectSelect, onNewProject, onRename, onDeleteProject }) {
  const { isAuthenticated, isGuest, user } = useAuthStore();
  const { t, locale } = useLocale();
  const { showToast } = useToast();
  const [projects, setProjects] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isOpening, setIsOpening] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [error, setError] = useState(null);
  const [doomed, setDoomed] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const newestRequest = useRef(0);

  const nameOf = (project) => project.title || t('project.untitled');

  const loadProjects = async () => {
    if (!user?.id) return;

    const request = ++newestRequest.current;
    setIsLoading(true);
    setError(null);
    try {
      const response = await projectService.listAllProjects(
        { userId: user.id, sortBy: 'updated_at', sortOrder: 'desc' }, { suppressToasts: true });
      if (request === newestRequest.current) setProjects(response.projects || []);
    } catch (err) {
      console.error('Failed to load projects:', err);
      if (request === newestRequest.current) setError('project.loadFailed');
    } finally {
      if (request === newestRequest.current) setIsLoading(false);
    }
  };

  const openProject = async (projectId, close) => {
    if (projectId === currentProjectId) return close();
    try {
      setIsOpening(true);
      setError(null);
      await onProjectSelect(projectId);
      close();
    } catch (err) {
      console.error('Failed to load project:', err);
      setError('project.openFailed');
    } finally {
      setIsOpening(false);
    }
  };

  const undoDelete = async (project) => {
    try {
      await apiClient.changeProjects('restore', [project.id]);
      showToast(t('projects.restoredOne', { name: nameOf(project) }), 'success');
    } catch (err) {
      showToast(`${t('projects.restoreFailed')}: ${failureReason(err)}`, 'error', 6000);
    }
  };

  const deleteProject = async () => {
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await onDeleteProject(doomed.id);
      newestRequest.current++; // a list asked for earlier still has it
      setIsLoading(false);
      setProjects((list) => list.filter((p) => p.id !== doomed.id));
      setDoomed(null);
      showToast(t('projects.deletedOne', { name: nameOf(doomed) }), 'success', 10_000, { label: t('projects.undo'), onClick: () => undoDelete(doomed) });
    } catch (err) {
      console.error('Failed to delete project:', err);
      setDeleteError(`${t('project.deleteFailed')}: ${failureReason(err)}`);
    } finally {
      setIsDeleting(false);
    }
  };

  if (isGuest || !isAuthenticated) return null;

  const changedAt = (value) => {
    const date = new Date(value);
    const now = new Date();
    const language = locale === 'tr' ? 'tr-TR' : 'en-GB';
    if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' });
    return date.toLocaleDateString(language, { day: 'numeric', month: 'short', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
  };

  const query = searchQuery.toLowerCase();
  // The open project may have been renamed since the list arrived
  const listed = projects.map((p) => (p.id === currentProjectId && title ? { ...p, title } : p));
  const shown = listed.filter(p => !query || matchesCollaborator(p, query) ||
    [p.title, p.description].some(text => text?.toLowerCase().includes(query)));
  const note = error ? t(error)
    : isLoading && !projects.length ? t('project.loading')
      : !shown.length ? t(query ? 'project.noMatch' : 'project.empty') : null;

  return (
    <>
      <HeaderMenu className="app-header__project" label={t('project.menu')} width={360} onOpen={loadProjects}
        button={<><span>{title || t('project.untitled')}</span><ChevronDown size={14} aria-hidden="true" /></>}>
        {(close) => (
          <>
            <div className="header-menu__rows">
              <button type="button" className="header-menu__row" onClick={() => { close(); onRename?.(); }}>{t('project.rename')}</button>
              <button type="button" className="header-menu__row" onClick={() => { close(); onNewProject?.(); }}>{t('project.new')}</button>
            </div>
            <input className="header-menu__search" type="search" placeholder={t('project.search')} aria-label={t('project.search')}
              value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
            {note && <p className="header-menu__note">{note}</p>}
            <div className="header-menu__list">
              {shown.map((project) => (
                <div key={project.id} className="header-menu__project">
                  <button type="button" className="header-menu__row" aria-current={project.id === currentProjectId || undefined}
                    disabled={isOpening} onClick={() => openProject(project.id, close)}>
                    <span>{nameOf(project)}</span>
                    <small>
                      {[collaboratorHandles(project), project.bpm && `${project.bpm} BPM`, project.updatedAt && changedAt(project.updatedAt)].filter(Boolean).join(', ')}
                    </small>
                  </button>
                  <button type="button" className="header-menu__delete" disabled={isOpening}
                    title={t('project.delete', { name: nameOf(project) })} aria-label={t('project.delete', { name: nameOf(project) })}
                    onClick={(e) => {
                      // The dialog gives the focus back to where it was, and the bin is about to go
                      e.currentTarget.closest('.header-menu').querySelector('button').focus();
                      close();
                      setDoomed(project);
                    }}>
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
      </HeaderMenu>
      <ConfirmationModal
        isOpen={!!doomed}
        variant="danger"
        busy={isDeleting}
        busyText={t('project.deleting')}
        error={deleteError}
        title={t('project.deleteTitle')}
        message={doomed && (
          <>
            <p>{t('project.deleteMessage', { name: nameOf(doomed) })}</p>
            {doomed.isPublic && <p>{t('project.deletePublic')}</p>}
            {doomed.id === currentProjectId && <p>{t('project.deleteOpen')}</p>}
          </>
        )}
        confirmText={t('projects.delete')}
        cancelText={t('projects.cancel')}
        onConfirm={deleteProject}
        onCancel={() => { setDoomed(null); setDeleteError(null); }}
      />
    </>
  );
}
