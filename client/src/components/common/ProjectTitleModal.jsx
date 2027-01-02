/**
 * Project Title Modal
 * Allows user to edit project title
 */

import React, { useState, useEffect } from 'react';
import { X, Save } from 'lucide-react';
import { useLocale } from '../../store/useLocaleStore';
import './ProjectTitleModal.css';

export default function ProjectTitleModal({ isOpen, onClose, currentTitle, onSave }) {
  const { t } = useLocale();
  const [title, setTitle] = useState(currentTitle || '');

  useEffect(() => {
    if (isOpen) {
      setTitle(currentTitle || '');
    }
  }, [isOpen, currentTitle]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, onClose]);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (title.trim()) {
      onSave(title.trim());
      onClose();
    }
  };

  // ✅ FIX: Use early return but ensure React can batch the state update properly
  if (!isOpen) {
    return null;
  }

  return (
    <div className="project-title-modal-overlay" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="project-title-modal" role="dialog" aria-modal="true" aria-label={t('project.rename')}>
        <div className="project-title-modal__header">
          <h2>{t('project.rename')}</h2>
          <button type="button" className="project-title-modal__close" aria-label={t('projects.close')} onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="project-title-modal__form">
          <div className="project-title-modal__field">
            <label htmlFor="project-title">{t('project.name')}</label>
            <input
              id="project-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={255}
              autoFocus
              required
            />
          </div>
          <div className="project-title-modal__actions">
            <button type="button" className="project-title-modal__button" onClick={onClose}>
              {t('projects.cancel')}
            </button>
            <button type="submit" className="project-title-modal__button project-title-modal__button--primary">
              <Save size={16} />
              {t('projects.save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
