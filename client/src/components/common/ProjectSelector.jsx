/** Name of the open project; opens the list of the user's projects. */
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useAuthStore } from '../../store/useAuthStore';
import { projectService } from '../../services/projectService';
import { ChevronDown } from 'lucide-react';
import HeaderMenu from '../layout/HeaderMenu';
import { useLocale } from '../../store/useLocaleStore';

export default function ProjectSelector({ currentProjectId, title, onProjectSelect, onNewProject, onRename }) {
  const { isAuthenticated, isGuest, user } = useAuthStore();
  const { t, locale } = useLocale();
  const [projects, setProjects] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [error, setError] = useState(null);
  const lastFetchedUserRef = useRef(null);
  const reloadedMissingProjectRef = useRef(null);

  const loadProjects = useCallback(async () => {
    if (!user?.id) return;

    setIsLoading(true);
    setError(null);
    try {
      const response = await projectService.listProjects({
        userId: user.id,
        limit: 50,
        sortBy: 'updated_at',
        sortOrder: 'desc',
      });

      const loadedProjects = response.projects || [];
      setProjects(loadedProjects);
    } catch (err) {
      console.error('Failed to load projects:', err);
      setError('project.loadFailed');
    } finally {
      setIsLoading(false);
    }
  }, [user?.id]);

  // Load projects ONCE per authenticated user
  useEffect(() => {
    if (isAuthenticated && !isGuest && user?.id) {
      if (lastFetchedUserRef.current !== user.id) {
        lastFetchedUserRef.current = user.id;
        loadProjects();
      }
    } else {
      lastFetchedUserRef.current = null;
      reloadedMissingProjectRef.current = null;
    }
  }, [isAuthenticated, isGuest, user?.id, loadProjects]);

  // If a newly created/selected project isn't in the list, reload AT MOST ONCE per projectId (fixes infinite 429 loop!)
  useEffect(() => {
    if (
      currentProjectId &&
      isAuthenticated &&
      !isGuest &&
      projects.length > 0 &&
      reloadedMissingProjectRef.current !== currentProjectId
    ) {
      const projectExists = projects.some((p) => p.id === currentProjectId);
      if (!projectExists) {
        reloadedMissingProjectRef.current = currentProjectId;
        loadProjects();
      }
    }
  }, [currentProjectId, projects, isAuthenticated, isGuest, loadProjects]);

  const openProject = async (projectId, close) => {
    if (projectId === currentProjectId) return close();
    try {
      setIsLoading(true);
      setError(null);
      await onProjectSelect(projectId);
      close();
    } catch (err) {
      console.error('Failed to load project:', err);
      setError('project.openFailed');
    } finally {
      setIsLoading(false);
    }
  };

  if (isGuest || !isAuthenticated) return null;

  const query = searchQuery.toLowerCase();
  const shown = projects.filter((p) => [p.title, p.description].some((text) => text?.toLowerCase().includes(query)) || !query);
  const note = error ? t(error)
    : isLoading && !projects.length ? t('project.loading')
      : !shown.length ? t(query ? 'project.noMatch' : 'project.empty') : null;

  return (
    <HeaderMenu className="app-header__project" label={t('project.menu')}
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
              <button key={project.id} type="button" className="header-menu__row" aria-current={project.id === currentProjectId || undefined}
                disabled={isLoading} onClick={() => openProject(project.id, close)}>
                <span>{project.title || t('project.untitled')}</span>
                <small>
                  {[project.bpm && `${project.bpm} BPM`, project.updatedAt && new Date(project.updatedAt)
                    .toLocaleDateString(locale === 'tr' ? 'tr-TR' : 'en-GB', { day: 'numeric', month: 'short' })].filter(Boolean).join(', ')}
                </small>
              </button>
            ))}
          </div>
        </>
      )}
    </HeaderMenu>
  );
}
