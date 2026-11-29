/**
 * Project Loading Screen
 * Nocturnal underground session loader shown while opening/switching projects
 */

import React from 'react';
import { useThemeStore } from '../../store/useThemeStore';
import { useLocale } from '../../store/useLocaleStore';
import DawgLogo from './DawgLogo';
import './ProjectLoadingScreen.css';

export default function ProjectLoadingScreen({ projectTitle = null, message = null }) {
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

  const steps = [
    t('boot.stepClean'),
    t('boot.stepInstruments'),
    t('boot.stepPatterns'),
    t('boot.stepMixer'),
  ];

  return (
    <div style={style} className="project-loading-screen" role="status" aria-live="polite">
      <div className="project-loading-screen__atmosphere" aria-hidden="true" />
      <div className="project-loading-screen__grid" aria-hidden="true" />

      <div className="project-loading-screen__card">
        <div className="project-loading-screen__header">
          <div className="project-loading-screen__logo">
            <DawgLogo size={40} variant="icon" />
          </div>
          <div className="project-loading-screen__eyebrow">
            <span className="project-loading-screen__dot" aria-hidden="true" />
            <span>{t('boot.projectEyebrow')}</span>
          </div>
        </div>

        <h2 className="project-loading-screen__title">
          {projectTitle || t('boot.projectLoading')}
        </h2>

        <p className="project-loading-screen__message">
          {message || t('boot.projectLoadingMsg')}
        </p>

        <div className="project-loading-screen__track" aria-hidden="true">
          <div className="project-loading-screen__sweep" />
        </div>

        <div className="project-loading-screen__steps">
          {steps.map((label, idx) => (
            <div key={idx} className="project-loading-screen__step">
              <span className="step-indicator" aria-hidden="true" />
              <span className="step-index">{String(idx + 1).padStart(2, '0')}</span>
              <span className="step-label">{label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
