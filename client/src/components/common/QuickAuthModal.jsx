/**
 * Signing in without leaving the page: what is open in the studio stays open.
 */

import React, { useId } from 'react';
import { createPortal } from 'react-dom';
import { Lock, LogIn, Mail, User, X } from 'lucide-react';
import { useLocale } from '@/store/useLocaleStore';
import { useAuthForm } from '../auth/useAuthForm.js';
import './QuickAuthModal.css';

export default function QuickAuthModal({ isOpen, ...rest }) {
  return isOpen ? createPortal(<AuthWindow {...rest} />, document.body) : null;
}

/** @param {'login'|'register'} [initialMode] */
function AuthWindow({ onClose, onSuccess, initialMode }) {
  const { t } = useLocale();
  const id = useId();
  const { mode, setMode, values, change, error, busy, submit } = useAuthForm(() => {
    sessionStorage.setItem('user-has-chosen', JSON.stringify(true));
    onClose();
    onSuccess?.();
  }, initialMode);
  const signingUp = mode === 'register';
  const close = () => { if (!busy) onClose(); };

  const field = (name, label, Icon, props) => (
    <div className="quick-auth-modal__field">
      <label className="quick-auth-modal__label" htmlFor={id + name}><Icon size={16} aria-hidden="true" />{t(label)}</label>
      <input id={id + name} name={name} value={values[name]} onChange={change} disabled={busy}
        aria-invalid={Boolean(error(name))} className={`quick-auth-modal__input ${error(name) ? 'error' : ''}`} {...props} />
      {error(name) && <span className="quick-auth-modal__error" role="alert">{error(name)}</span>}
    </div>
  );

  return (
    <div className="quick-auth-modal-overlay" data-session-ui onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') close(); }}>
      <div className="quick-auth-modal" role="dialog" aria-modal="true" aria-labelledby={`${id}title`} aria-busy={busy}>
        <div className="quick-auth-modal__header">
          <div className="quick-auth-modal__header-content">
            <div className="quick-auth-modal__icon-wrapper">{signingUp ? <User size={24} /> : <LogIn size={24} />}</div>
            <h2 id={`${id}title`} className="quick-auth-modal__title">{t(signingUp ? 'auth.signUp' : 'auth.signIn')}</h2>
          </div>
          <button type="button" className="quick-auth-modal__close" onClick={close} disabled={busy} aria-label={t('auth.close')}>
            <X size={20} />
          </button>
        </div>

        <div className="quick-auth-modal__tabs">
          {[['login', 'auth.signIn', <LogIn key="i" size={18} />], ['register', 'auth.signUp', <User key="i" size={18} />]].map(([name, label, icon]) => (
            <button key={name} type="button" disabled={busy} aria-pressed={mode === name}
              className={`quick-auth-modal__tab ${mode === name ? 'active' : ''}`} onClick={() => setMode(name)}>
              {icon}{t(label)}
            </button>
          ))}
        </div>

        <form className="quick-auth-modal__form" onSubmit={submit} noValidate>
          {field('email', 'auth.email', Mail, { type: 'email', autoComplete: 'email', placeholder: t('auth.emailExample'), autoFocus: true })}
          {signingUp && field('username', 'auth.username', User, { type: 'text', autoComplete: 'username', maxLength: 30 })}
          {signingUp && field('displayName', 'auth.displayName', User, { type: 'text', autoComplete: 'name', maxLength: 100 })}
          {field('password', 'auth.password', Lock, { type: 'password', autoComplete: signingUp ? 'new-password' : 'current-password' })}
          {error('form') && <div className="quick-auth-modal__error-message" role="alert">{error('form')}</div>}
          <button type="submit" className="quick-auth-modal__submit" disabled={busy}>
            {t(busy ? (signingUp ? 'auth.signingUp' : 'auth.signingIn') : (signingUp ? 'auth.signUp' : 'auth.signIn'))}
          </button>
        </form>
      </div>
    </div>
  );
}
