import React from 'react';
import { useThemeStore } from '../../store/useThemeStore';
import { useLocale } from '../../store/useLocaleStore';
import DawgLogo from '../common/DawgLogo';
import './LoadingScreen.css';

/**
 * DAWG Studio Boot Loading Screen
 * Seamless darkroom transition from StartUpScreen into the live audio studio.
 */
const LoadingScreen = ({ message }) => {
  const getActiveTheme = useThemeStore((state) => state.getActiveTheme);
  const { t } = useLocale();
  const theme = getActiveTheme();

  const style = {
    '--bg-primary': theme.zenith['bg-primary'],
    '--bg-secondary': theme.zenith['bg-secondary'],
    '--bg-tertiary': theme.zenith['bg-tertiary'],
    '--text-primary': theme.zenith['text-primary'],
    '--text-secondary': theme.zenith['text-secondary'],
    '--text-tertiary': theme.zenith['text-tertiary'],
    '--accent-hot': theme.zenith['accent-hot'],
    '--accent-hot-rgb': theme.zenith['accent-hot-rgb'],
  };

  const brandText = 'DAWG';

  return (
    <div style={style} className="studio-boot" role="status" aria-live="polite">
      {/* Nocturnal chiaroscuro atmosphere + architectural grid */}
      <div className="studio-boot__atmosphere" aria-hidden="true" />
      <div className="studio-boot__grid" aria-hidden="true" />
      <div className="studio-boot__beam" aria-hidden="true" />
      <div className="studio-boot__vignette" aria-hidden="true" />

      {/* Recessed watermark echoing StartUpScreen */}
      <div className="studio-boot__monolith" aria-hidden="true">
        DAWG
      </div>

      {/* Minimal perimeter top bar */}
      <header className="studio-boot__topbar">
        <div className="studio-boot__brand">
          <DawgLogo size={24} variant="icon" />
          <span className="studio-boot__brand-name">DAWG</span>
        </div>
        <div className="studio-boot__signal">
          <span className="studio-boot__signal-dot" aria-hidden="true" />
          <span>{t('boot.engineTag')}</span>
        </div>
      </header>

      {/* Centered darkroom boot centerpiece */}
      <main className="studio-boot__stage">
        <div className="studio-boot__emblem">
          <DawgLogo size={54} variant="icon" />
        </div>

        <h1 className="studio-boot__wordmark" aria-label="DAWG">
          {brandText.split('').map((letter, index) => (
            <span
              key={index}
              className="studio-boot__letter"
              style={{ animationDelay: `${index * 85}ms` }}
            >
              {letter}
            </span>
          ))}
        </h1>

        <div className="studio-boot__track" aria-hidden="true">
          <div className="studio-boot__sweep" />
        </div>

        <p className="studio-boot__status">
          {message || t('boot.loading')}
        </p>
      </main>

      {/* Minimal perimeter footer */}
      <footer className="studio-boot__footer">
        <div className="studio-boot__footer-left">
          <span className="studio-boot__rec-tag">REC</span>
          <span>{t('boot.ready')}</span>
        </div>
        <span className="studio-boot__footer-right">DAWG // 001</span>
      </footer>
    </div>
  );
};

export default LoadingScreen;
