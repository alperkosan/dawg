/**
 * Authentication Screen
 * Login and Register UI
 */

import React, { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLocale } from '../../store/useLocaleStore.js';
import { useAuthForm } from './useAuthForm.js';
import DawgLogo from '../common/DawgLogo';
import './AuthScreen.css';

export default function AuthScreen({ onSuccess, onGuest }) {
  const [searchParams] = useSearchParams();
  const { t } = useLocale();
  const { mode, setMode, values, change, error, busy, submit } = useAuthForm(onSuccess, searchParams.get('mode'));
  // Update mode when URL param changes
  useEffect(() => {
    const urlMode = searchParams.get('mode');
    if (urlMode && (urlMode === 'login' || urlMode === 'register')) {
      setMode(urlMode);
    }
  }, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="auth-screen">
      <div className="auth-container">
        <div className="auth-header">
          <DawgLogo size={48} variant="full" />
          <h1 className="auth-logo">DAWG</h1>
          <p className="auth-tagline">{t('auth.tagline')}</p>
        </div>

        <div className="auth-tabs">
          <button
            className={`auth-tab ${mode === 'login' ? 'active' : ''}`}
            onClick={() => setMode('login')}
          >
            {t('auth.signIn')}
          </button>
          <button
            className={`auth-tab ${mode === 'register' ? 'active' : ''}`}
            onClick={() => setMode('register')}
          >
            {t('auth.signUp')}
          </button>
        </div>

        <form className="auth-form" onSubmit={submit} noValidate>
          <div className="form-group">
            <label htmlFor="email">{t('auth.email')}</label>
            <input
              id="email"
              name="email"
              type="email"
              value={values.email}
              onChange={change}
              placeholder={t('auth.emailExample')}
              className={error('email') ? 'error' : ''}
              autoComplete="email"
            />
            {error('email') && <span className="error-message" role="alert">{error('email')}</span>}
          </div>

          {mode === 'register' && (
            <>
              <div className="form-group">
                <label htmlFor="username">{t('auth.username')}</label>
                <input
                  id="username"
                  name="username"
                  type="text"
                  value={values.username}
                  onChange={change}
                  maxLength={30}
                  className={error('username') ? 'error' : ''}
                  autoComplete="username"
                />
                {error('username') && <span className="error-message" role="alert">{error('username')}</span>}
              </div>

              <div className="form-group">
                <label htmlFor="displayName">{t('auth.displayName')}</label>
                <input
                  id="displayName"
                  name="displayName"
                  type="text"
                  value={values.displayName}
                  onChange={change}
                  maxLength={100}
                  autoComplete="name"
                />
              </div>
            </>
          )}

          <div className="form-group">
            <label htmlFor="password">{t('auth.password')}</label>
            <input
              id="password"
              name="password"
              type="password"
              value={values.password}
              onChange={change}
              placeholder="••••••••"
              className={error('password') ? 'error' : ''}
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
            />
            {error('password') && <span className="error-message" role="alert">{error('password')}</span>}
          </div>

          {error('form') && <div className="error-banner" role="alert">{error('form')}</div>}

          <button
            type="submit"
            className="auth-submit"
            disabled={busy}
          >
            {t(busy ? (mode === 'login' ? 'auth.signingIn' : 'auth.signingUp') : (mode === 'login' ? 'auth.signIn' : 'auth.signUp'))}
          </button>
        </form>

        <div className="auth-divider">
          <span>{t('auth.or')}</span>
        </div>

        <button
          className="auth-guest"
          onClick={onGuest}
          disabled={busy}
        >
          {t('auth.guest')}
        </button>

        {mode === 'login' && (
          <p className="auth-hint">
            {t('auth.noAccount')}{' '}
            <button
              className="auth-link"
              onClick={() => setMode('register')}
            >
              {t('auth.signUp')}
            </button>
          </p>
        )}

        {mode === 'register' && (
          <p className="auth-hint">
            {t('auth.haveAccount')}{' '}
            <button
              className="auth-link"
              onClick={() => setMode('login')}
            >
              {t('auth.signIn')}
            </button>
          </p>
        )}
      </div>
    </div>
  );
}

