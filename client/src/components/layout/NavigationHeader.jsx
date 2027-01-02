/**
 * Top row, the same on every page: where you are, what you are working on, and your account.
 * Project name, save and export only appear in the studio.
 */

import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { SessionBar } from '@/features/sessions/SessionsUI';
import { useSessions } from '@/features/sessions/useSessions';
import { ApiLogBadge } from '../debug/ApiLogOverlay';
import HeaderMenu from './HeaderMenu';
import { useCompactStudio } from '@/hooks/useCompactStudio';
import { LogOut, Menu, Piano } from 'lucide-react';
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
  const { pathname, search } = useLocation();
  const session = useSessions(s => s.session);
  const { isAuthenticated, user, isGuest, signInOpen, setSignInOpen } = useAuthStore();
  const { t } = useLocale();
  const volume = usePlaybackStore(s => s.listeningVolume);
  const typing = usePlaybackStore((s) => s.keyboardPianoMode);
  const [leaving, setLeaving] = useState(false);

  const isMember = isAuthenticated && !isGuest;
  const inStudio = pathname.startsWith('/daw');
  const compact = useCompactStudio() && inStudio;
  const userName = user?.displayName || user?.username || 'User';
  const places = [
    ['/daw', t('nav.daw')],
    ['/media', t('nav.media')],
    ...(isMember ? [['/projects', t('nav.projects')]] : []),
    ...(isMember && user?.isAdmin ? [['/admin', t('nav.admin')]] : []),
  ];

  const handleLogout = async () => {
    if (leaving) return;
    setLeaving(true); // a last save may take a moment
    await authService.logout();
    sessionStorage.removeItem('user-has-chosen');
    window.location.href = '/';
  };

  if (inStudio && session && new URLSearchParams(search).get('session') === session.id) {
    return <header className="app-header app-header--session" data-session-ui>
      <SessionBar session={session} key={session.id} />
      <ApiLogBadge />
      <SettingsMenu inStudio={false} />
    </header>;
  }

  return (
    <header className={compact ? 'app-header app-header--compact' : 'app-header'}>
      {compact ? (
        <HeaderMenu className="app-header__icon" label={t('nav.menu')} button={<Menu size={20} />}>
          {(close) => <nav className="header-menu__rows">
            <Link className="header-menu__row" to="/" onClick={close}><DawgLogo size={20} variant="icon" /> DAWG</Link>
            {places.map(([to, label]) => (
              <Link className="header-menu__row" key={to} to={to} onClick={close}
                aria-current={pathname.startsWith(to) ? 'page' : undefined}>{label}</Link>
            ))}
            <button className="header-menu__row" type="button" aria-pressed={typing}
              onClick={() => { usePlaybackStore.getState().setKeyboardPianoMode(!typing); close(); }}>
              <Piano size={18} />{t(typing ? 'header.typingOn' : 'header.typingOff')}
            </button>
            <label className="header-menu__row">
              {t('dock.listen')}
              <input type="range" min="0" max="100" value={volume} aria-label={t('dock.volume')}
                onChange={e => usePlaybackStore.getState().setListeningVolume(Number(e.target.value))} />
              <output>{volume}%</output>
            </label>
          </nav>}
        </HeaderMenu>
      ) : (
        <>
          <Link to="/" className="app-header__brand" aria-label="DAWG">
            <DawgLogo size={26} variant="icon" />
            <span>DAWG</span>
          </Link>
          <nav className="app-header__places">
            {places.map(([to, label]) => (
              <Link key={to} to={to} aria-current={pathname.startsWith(to) ? 'page' : undefined}>{label}</Link>
            ))}
          </nav>
        </>
      )}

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
        <ApiLogBadge />
        {inStudio && (
          <>
            {!compact && <button type="button" className="app-header__icon" aria-pressed={typing} title={t(typing ? 'header.typingOn' : 'header.typingOff')}
              aria-label={t('dock.typing')} onClick={() => usePlaybackStore.getState().setKeyboardPianoMode(!typing)}>
              <Piano size={18} />
            </button>}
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
            <span className="app-header__user" title={userName} role={leaving ? 'status' : undefined}>{leaving ? t('auth.signingOut') : userName}</span>
            <button type="button" className="app-header__icon" onClick={handleLogout} disabled={leaving} title={t('nav.logout')} aria-label={t('nav.logout')}>
              <LogOut size={16} />
            </button>
          </>
        ) : isGuest ? (
          <button type="button" className="app-header__sign-in" onClick={() => setSignInOpen(true)}>{t('nav.signIn')}</button>
        ) : null}
      </div>
      <QuickAuthModal isOpen={signInOpen} onClose={() => setSignInOpen(false)} />
    </header>
  );
}
