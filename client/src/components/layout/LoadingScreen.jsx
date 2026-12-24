import React from 'react';
import { useThemeStore } from '../../store/useThemeStore';
import { useLocale } from '../../store/useLocaleStore';
import { DAY_PARTS, dayPartStyle, useDayPart } from '../../utils/dayPart';
import DawgLogo from '../common/DawgLogo';
import './LoadingScreen.css';

// The studio theme colours the night; by day the screen keeps the light of the entry screen
const daylight = (part) => {
  const { ink, hot } = DAY_PARTS[part];
  return {
    ...dayPartStyle(part),
    '--bg-primary': 'rgb(var(--day-base))',
    '--text-primary': `rgb(${ink})`,
    '--text-secondary': `rgba(${ink}, 0.78)`,
    '--text-tertiary': `rgba(${ink}, 0.66)`,
    '--accent-hot': `rgb(${hot})`,
    '--accent-hot-rgb': hot.join(', '),
  };
};

/**
 * DAWG Studio Boot Loading Screen
 * Seamless transition from StartUpScreen into the live audio studio, in the same light.
 * `seamless`: the screen before it was already lit, so do not fade in from the dark page.
 */
const LoadingScreen = ({ message, seamless = false }) => {
  const getActiveTheme = useThemeStore((state) => state.getActiveTheme);
  const { t } = useLocale();
  const theme = getActiveTheme();

  const part = useDayPart();

  const style = part !== 'night' ? daylight(part) : {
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
    <div style={style} className={`studio-boot ${seamless ? 'studio-boot--seamless' : ''}`} role="status" aria-live="polite">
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
