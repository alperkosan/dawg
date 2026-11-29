import React from 'react';
import { useThemeStore } from '../../store/useThemeStore';
import { useLocale } from '../../store/useLocaleStore';
import { BRAND_ASSETS } from '../../config/brandAssets';
import './LoadingScreen.css';

const LoadingScreen = ({ message }) => {
  const getActiveTheme = useThemeStore(state => state.getActiveTheme);
  const { t } = useLocale();
  const theme = getActiveTheme();

  const style = {
    '--bg-primary': theme.zenith['bg-primary'],
    '--bg-secondary': theme.zenith['bg-secondary'],
    '--bg-tertiary': theme.zenith['bg-tertiary'],
    '--text-primary': theme.zenith['text-primary'],
    '--text-secondary': theme.zenith['text-secondary'],
    '--accent-cool': theme.zenith['accent-cool'],
  };

  const brandText = 'DAWG';

  return (
    <div
      style={{
        ...style,
        position: 'relative',
        overflow: 'hidden',
      }}
      className="w-screen h-screen flex flex-col items-center justify-center text-[var(--text-primary)] font-mono loading-screen-background"
    >
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          backgroundImage: `radial-gradient(circle at 50% 45%, rgba(10, 12, 20, 0.38) 0%, var(--bg-primary) 78%), url('${BRAND_ASSETS.splashBg}')`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          opacity: 0.45,
          pointerEvents: 'none',
        }}
      />

      <div
        className="text-center flex flex-col items-center"
        style={{ position: 'relative', zIndex: 1 }}
      >
        <img
          src={BRAND_ASSETS.mark}
          alt="DAWG"
          width={76}
          height={76}
          style={{
            width: 76,
            height: 76,
            borderRadius: 18,
            objectFit: 'cover',
            marginBottom: 16,
            boxShadow: '0 0 0 1px rgba(130, 115, 255, 0.45), 0 14px 36px rgba(90, 90, 255, 0.38)',
          }}
        />
        <h1 className="text-4xl font-bold tracking-widest mb-3">
          {brandText.split('').map((letter, index) => (
            <span
              key={index}
              className="zenith-letter"
              style={{ animationDelay: `${index * 90}ms` }}
            >
              {letter}
            </span>
          ))}
        </h1>
        <p className="text-sm text-[var(--text-secondary)]">
          {message || t('boot.loading')}
        </p>
      </div>
      <div className="loading-bar-container" style={{ position: 'relative', zIndex: 1 }}>
        <div className="loading-bar"></div>
      </div>
    </div>
  );
};

export default LoadingScreen;
