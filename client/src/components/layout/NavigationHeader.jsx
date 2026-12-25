/**
 * Top row, the same on every page: where you are, what you are working on, and your account.
 * Project name, save and export only appear in the studio.
 */

import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { LogOut, Piano } from 'lucide-react';
import { useAuthStore } from '../../store/useAuthStore';
import { authService } from '../../services/authService';
import { usePlaybackStore } from '../../store/usePlaybackStore';
import { useLocale } from '../../store/useLocaleStore';
import QuickAuthModal from '../common/QuickAuthModal';
import ProjectSelector from '../common/ProjectSelector';
import DawgLogo from '../common/DawgLogo';
import { BrandIcon } from '../icons/BrandIcons';
import SettingsMenu from './SettingsMenu';
import '@fontsource-variable/archivo/wdth.css';
import './NavigationHeader.css';

export default function NavigationHeader({
  currentProjectId, currentProjectTitle, onProjectSelect, onNewProject, onDeleteProject, onEditTitle, onSave, onExport, saveStatus = 'saved',
  foreignAuthor = null, // name of the owner while somebody else's project is open
}) {
  const { pathname } = useLocation();
  const { isAuthenticated, user, isGuest } = useAuthStore();
  const { t } = useLocale();
  const typing = usePlaybackStore((s) => s.keyboardPianoMode);
  const [showAuthModal, setShowAuthModal] = useState(false);

  const isMember = isAuthenticated && !isGuest;
  const inStudio = pathname.startsWith('/daw');
  const userName = user?.displayName || user?.username || 'User';
  const places = [
    ['/daw', t('nav.daw')],
    ['/media', t('nav.media')],
    ...(isMember ? [['/projects', t('nav.projects')]] : []),
    ...(isMember && user?.isAdmin ? [['/admin', t('nav.admin')]] : []),
  ];

  const handleLogout = async () => {
    await authService.logout();
    sessionStorage.removeItem('user-has-chosen');
    window.location.href = '/';
  };

  return (
    <header className="app-header">
      <Link to="/" className="app-header__brand" aria-label="DAWG">
        <DawgLogo size={26} variant="icon" />
        <span>DAWG</span>
      </Link>
      <nav className="app-header__places">
        {places.map(([to, label]) => (
          <Link key={to} to={to} aria-current={pathname.startsWith(to) ? 'page' : undefined}>{label}</Link>
        ))}
      </nav>

      {inStudio && (
        <div className="app-header__work">
          {isMember
            ? <ProjectSelector currentProjectId={currentProjectId} title={currentProjectTitle}
                onProjectSelect={onProjectSelect} onNewProject={onNewProject} onRename={onEditTitle} onDeleteProject={onDeleteProject} />
            : <span className="app-header__project">{t('project.untitled')}</span>}
          {isMember && foreignAuthor !== null && (
            <button type="button" className="app-header__foreign" onClick={onSave} title={t('project.copyTitle')}>
              {t('project.foreign').replace('{author}', foreignAuthor)}
            </button>
          )}
          {isMember && saveStatus !== 'saved' && (
            <span className="app-header__status" data-status={saveStatus} role="status">{t(`header.${saveStatus}`)}</span>
          )}
        </div>
      )}

      <div className="app-header__end">
        {inStudio && (
          <>
            <button type="button" className="app-header__icon" aria-pressed={typing} title={t(typing ? 'header.typingOn' : 'header.typingOff')}
              aria-label={t('dock.typing')} onClick={() => usePlaybackStore.getState().setKeyboardPianoMode(!typing)}>
              <Piano size={18} />
            </button>
            <button type="button" className="app-header__icon" title={t('toolbar.save')} aria-label={t('toolbar.save')} disabled={saveStatus === 'saving'} onClick={onSave}>
              <BrandIcon name="save" size={18} />
            </button>
            <button type="button" className="app-header__icon" title={t('toolbar.export')} aria-label={t('toolbar.export')} onClick={onExport}>
              <BrandIcon name="export" size={18} />
            </button>
          </>
        )}
        <SettingsMenu inStudio={inStudio} />
        {isAuthenticated ? (
          <>
            <span className="app-header__user" title={userName}>{userName}</span>
            <button type="button" className="app-header__icon" onClick={handleLogout} title={t('nav.logout')} aria-label={t('nav.logout')}>
              <LogOut size={16} />
            </button>
          </>
        ) : isGuest ? (
          <button type="button" className="app-header__sign-in" onClick={() => setShowAuthModal(true)}>{t('nav.signIn')}</button>
        ) : null}
      </div>
      <QuickAuthModal isOpen={showAuthModal} onClose={() => setShowAuthModal(false)} onSuccess={() => setShowAuthModal(false)} />
    </header>
  );
}
