/**
 * Navigation Header
 * Top navigation bar for switching between Media and DAW
 */

import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuthStore } from '../../store/useAuthStore';
import { authService } from '../../services/authService';
import QuickAuthModal from '../common/QuickAuthModal';
import ProjectSelector from '../common/ProjectSelector';
import { Home, LogOut, User, Music, Settings, FolderOpen, Edit2 } from 'lucide-react';
import DawgLogo from '../common/DawgLogo';
import { useLocale } from '../../store/useLocaleStore';
import './NavigationHeader.css';

export default function NavigationHeader({ currentProjectId, currentProjectTitle, onProjectSelect, onNewProject, onEditTitle }) {
  const location = useLocation();
  const { isAuthenticated, user, isGuest } = useAuthStore();
  const { locale, setLocale, t } = useLocale();
  const [showAuthModal, setShowAuthModal] = useState(false);

  const handleLogout = async () => {
    await authService.logout();
    sessionStorage.removeItem('user-has-chosen');
    window.location.href = '/';
  };

  const handleAuthSuccess = () => {
    // User is now authenticated, modal will close
    // State is updated automatically by authService
    setShowAuthModal(false);
  };

  return (
    <nav className="navigation-header">
      <div className="navigation-header__container">
        <div className="navigation-header__brand">
          <Link to="/" className="navigation-header__logo">
            <DawgLogo size={28} variant="icon" />
            <span>DAWG</span>
          </Link>
        </div>

        <div className="navigation-header__links">
          <Link
            to="/media"
            className={`navigation-header__link ${location.pathname.startsWith('/media') ? 'active' : ''}`}
          >
            <Home size={16} />
            <span>{t('nav.media')}</span>
          </Link>
          <Link
            to="/daw"
            className={`navigation-header__link ${location.pathname.startsWith('/daw') ? 'active' : ''}`}
          >
            <Music size={16} />
            <span>{t('nav.daw')}</span>
          </Link>
          {isAuthenticated && !isGuest && (
            <>
              <Link
                to="/projects"
                className={`navigation-header__link ${location.pathname.startsWith('/projects') ? 'active' : ''}`}
              >
                <FolderOpen size={16} />
                <span>{t('nav.projects')}</span>
              </Link>
              <Link
                to="/admin"
                className={`navigation-header__link ${location.pathname.startsWith('/admin') ? 'active' : ''}`}
              >
                <Settings size={16} />
                <span>{t('nav.admin')}</span>
              </Link>
            </>
          )}
          
          {/* Project Selector and Title - Only show in DAW */}
          {location.pathname.startsWith('/daw') && isAuthenticated && !isGuest && (
            <>
              {currentProjectTitle && (
                <button
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    console.log('📝 Edit title button clicked');
                    onEditTitle?.();
                  }}
                  className="navigation-header__project-title"
                  title={t('nav.editTitle')}
                  type="button"
                >
                  <span>{currentProjectTitle}</span>
                  <Edit2 size={13} />
                </button>
              )}
              <ProjectSelector
                currentProjectId={currentProjectId}
                onProjectSelect={onProjectSelect}
                onNewProject={onNewProject}
              />
            </>
          )}
        </div>

        <div className="navigation-header__user">
          <div className="navigation-header__lang" role="group" aria-label="Language">
            <button
              type="button"
              onClick={() => setLocale('tr')}
              className={`navigation-header__lang-btn ${locale === 'tr' ? 'active' : ''}`}
            >
              TR
            </button>
            <button
              type="button"
              onClick={() => setLocale('en')}
              className={`navigation-header__lang-btn ${locale === 'en' ? 'active' : ''}`}
            >
              EN
            </button>
          </div>
          {isAuthenticated ? (
            <>
              <div className="navigation-header__user-info">
                <User size={16} />
                <span>{user?.displayName || user?.username || 'User'}</span>
              </div>
              <button
                className="navigation-header__logout"
                onClick={handleLogout}
                title={t('nav.logout')}
              >
                <LogOut size={16} />
              </button>
            </>
          ) : isGuest ? (
            <button
              onClick={() => setShowAuthModal(true)}
              className="navigation-header__auth-link"
            >
              {t('nav.signIn')}
            </button>
          ) : null}
        </div>
      </div>
      <QuickAuthModal
        isOpen={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        onSuccess={handleAuthSuccess}
      />
    </nav>
  );
}

