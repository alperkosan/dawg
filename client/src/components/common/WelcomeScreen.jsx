/**
 * Welcome Screen
 * Shown after authentication — choose directly between DAWG Studio and DAWG Media.
 * Architectural pro-audio aesthetic matching StartUpScreen (zero AI slop).
 */

import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/useAuthStore';
import { useLocale } from '../../store/useLocaleStore';
import { authService } from '../../services/authService';
import { ArrowUpRight, LogOut, Sliders, Disc3 } from 'lucide-react';
import { dayPartStyle, useDayPart } from '../../utils/dayPart';
import DawgLogo from './DawgLogo';
import './WelcomeScreen.css';

export default function WelcomeScreen({ onChoose }) {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const { locale, setLocale, t } = useLocale();

  const part = useDayPart();

  const handleChoose = (path) => {
    sessionStorage.setItem('user-has-chosen', JSON.stringify(true));
    if (path === '/daw') {
      sessionStorage.setItem('daw-auto-start', JSON.stringify(true));
    } else {
      sessionStorage.removeItem('daw-auto-start');
    }
    if (onChoose) {
      onChoose();
    }
    navigate(path);
  };

  const [leaving, setLeaving] = useState(false);
  const handleLogout = async () => {
    setLeaving(true);
    await authService.logout();
    sessionStorage.removeItem('user-has-chosen');
    navigate('/auth');
  };

  const producerName = user?.displayName || user?.username || 'Producer';

  return (
    <div className="welcome-screen" style={dayPartStyle(part)}>
      <header className="welcome-topbar">
        <div className="welcome-brand">
          <DawgLogo size={28} variant="icon" />
          <span className="welcome-brand__name">DAWG</span>
          <span className="welcome-brand__sep" aria-hidden="true" />
          <span className="welcome-brand__user">{producerName}</span>
        </div>

        <div className="welcome-topbar__right">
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

          <button
            type="button"
            className="welcome-logout"
            onClick={handleLogout}
            disabled={leaving}
          >
            <LogOut size={14} />
            <span>{t(leaving ? 'auth.signingOut' : 'welcome.logout')}</span>
          </button>
        </div>
      </header>

      <main className="welcome-container">
        <div className="welcome-header">
          <div className="welcome-eyebrow">
            <span className="welcome-eyebrow__rule" aria-hidden="true" />
            <span>{t(`welcome.hello.${part}`)}, {producerName}</span>
          </div>
          <h1 className="welcome-title">{t('welcome.subtitle')}</h1>
        </div>

        <div className="welcome-options">
          <button
            type="button"
            className="welcome-option welcome-option--primary"
            onClick={() => handleChoose('/daw')}
          >
            <div className="welcome-option__top">
              <span className="welcome-option__index">01 · {t('welcome.dawTag')}</span>
              <span className="welcome-option__icon">
                <Sliders size={18} />
              </span>
            </div>
            <div className="welcome-option__body">
              <h2 className="welcome-option__title">{t('welcome.dawTitle')}</h2>
              <p className="welcome-option__description">{t('welcome.dawDesc')}</p>
            </div>
            <div className="welcome-option__foot">
              <span>{t('boot.enter')}</span>
              <ArrowUpRight size={16} />
            </div>
          </button>

          <button
            type="button"
            className="welcome-option"
            onClick={() => handleChoose('/media')}
          >
            <div className="welcome-option__top">
              <span className="welcome-option__index">02 · {t('welcome.mediaTag')}</span>
              <span className="welcome-option__icon">
                <Disc3 size={18} />
              </span>
            </div>
            <div className="welcome-option__body">
              <h2 className="welcome-option__title">{t('welcome.mediaTitle')}</h2>
              <p className="welcome-option__description">{t('welcome.mediaDesc')}</p>
            </div>
            <div className="welcome-option__foot">
              <span>{t('nav.media')}</span>
              <ArrowUpRight size={16} />
            </div>
          </button>
        </div>
      </main>
    </div>
  );
}
