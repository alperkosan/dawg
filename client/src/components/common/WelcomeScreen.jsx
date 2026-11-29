/**
 * Welcome Screen
 * Shows after login - user chooses between Media and DAW
 */

import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/useAuthStore';
import { useLocale } from '../../store/useLocaleStore';
import { authService } from '../../services/authService';
import { BRAND_ASSETS } from '../../config/brandAssets';
import { Music, Home, LogOut } from 'lucide-react';
import DawgLogo from './DawgLogo';
import './WelcomeScreen.css';

export default function WelcomeScreen({ onChoose }) {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const { locale, setLocale, t } = useLocale();

  const handleChoose = (path) => {
    sessionStorage.setItem('user-has-chosen', JSON.stringify(true));
    if (path === '/daw') {
      sessionStorage.setItem('daw-auto-start', JSON.stringify(true));
    } else {
      sessionStorage.removeItem('daw-auto-start');
    }
    // ✅ FIX: Call onChoose callback to update parent state
    if (onChoose) {
      onChoose();
    }
    navigate(path);
  };

  const handleLogout = async () => {
    await authService.logout();
    sessionStorage.removeItem('user-has-chosen');
    navigate('/auth');
  };

  return (
    <div className="welcome-screen">
      <div className="welcome-lang" role="group" aria-label="Language">
        <button
          type="button"
          className={`welcome-lang__btn ${locale === 'tr' ? 'active' : ''}`}
          onClick={() => setLocale('tr')}
        >
          TR
        </button>
        <button
          type="button"
          className={`welcome-lang__btn ${locale === 'en' ? 'active' : ''}`}
          onClick={() => setLocale('en')}
        >
          EN
        </button>
      </div>

      <div className="welcome-container">
        <div className="welcome-header">
          <DawgLogo size={56} variant="full" />
          <h1 className="welcome-title">{t('welcome.hello')}, {user?.displayName || user?.username || 'Producer'}!</h1>
          <p className="welcome-subtitle">{t('welcome.subtitle')}</p>
        </div>

        <div className="welcome-options">
          <button
            className="welcome-option"
            onClick={() => handleChoose('/media')}
          >
            <div
              className="welcome-option__banner"
              style={{ backgroundImage: `url(${BRAND_ASSETS.socialHero})` }}
            >
              <div className="welcome-option__icon">
                <Home size={28} />
              </div>
            </div>
            <div className="welcome-option__body">
              <h2 className="welcome-option__title">{t('welcome.mediaTitle')}</h2>
              <p className="welcome-option__description">
                {t('welcome.mediaDesc')}
              </p>
            </div>
          </button>

          <button
            className="welcome-option"
            onClick={() => handleChoose('/daw')}
          >
            <div
              className="welcome-option__banner"
              style={{ backgroundImage: `url(${BRAND_ASSETS.splashBg})` }}
            >
              <div className="welcome-option__icon">
                <Music size={28} />
              </div>
            </div>
            <div className="welcome-option__body">
              <h2 className="welcome-option__title">{t('welcome.dawTitle')}</h2>
              <p className="welcome-option__description">
                {t('welcome.dawDesc')}
              </p>
            </div>
          </button>
        </div>

        <div className="welcome-footer">
          <button
            className="welcome-logout"
            onClick={handleLogout}
          >
            <LogOut size={18} />
            {t('welcome.logout')}
          </button>
        </div>
      </div>
    </div>
  );
}

