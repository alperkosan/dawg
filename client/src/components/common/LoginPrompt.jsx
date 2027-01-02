/**
 * Shown to a guest who tries to save
 */

import React, { useState } from 'react';
import { useLocale } from '../../store/useLocaleStore';
import QuickAuthModal from './QuickAuthModal';
import './LoginPrompt.css';

export default function LoginPrompt({ isOpen, onClose, onLogin }) {
  const { t } = useLocale();
  const [authMode, setAuthMode] = useState(null); // 'login' | 'register' while that window is open

  if (!isOpen) return null;

  return (
    <>
      <div className="login-prompt-overlay" onClick={onClose}>
        <div className="login-prompt-modal" onClick={(e) => e.stopPropagation()}>
          <div className="login-prompt-header">
            <h2>{t('auth.promptTitle')}</h2>
            <button type="button" className="login-prompt-close" aria-label={t('auth.close')} onClick={onClose}>×</button>
          </div>

          <div className="login-prompt-content">
            <p>{t('auth.promptText')}</p>
            <div className="login-prompt-actions">
              <button type="button" className="login-prompt-button primary" onClick={() => setAuthMode('login')}>{t('auth.signIn')}</button>
              <button type="button" className="login-prompt-button secondary" onClick={() => setAuthMode('register')}>{t('auth.signUp')}</button>
              <button type="button" className="login-prompt-button ghost" onClick={onClose}>{t('auth.promptLater')}</button>
            </div>
          </div>
        </div>
      </div>

      <QuickAuthModal isOpen={Boolean(authMode)} initialMode={authMode} onClose={() => setAuthMode(null)}
        onSuccess={() => { onClose(); onLogin?.(); }} />
    </>
  );
}
