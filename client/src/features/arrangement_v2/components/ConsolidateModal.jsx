/**
 * Asked before clips, a track or a pattern become audio: what goes into the sound. Where it goes was chosen in the menu.
 * The answer is kept for the next time and for quick render.
 */

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AudioWaveform, X, Loader2 } from 'lucide-react';
import { renderSettings } from '@/lib/audio/renderSettings';
import ShortcutManager, { SHORTCUT_PRIORITY } from '@/lib/core/ShortcutManager';
import { useArrangementTexts } from '../arrangementTexts';
import './ConsolidateModal.css';

const TAIL_MODES = ['leave', 'cut', 'wrap'];

export function ConsolidateModal({
  isOpen,
  title: givenTitle,
  subtitle = '',
  isRendering = false,
  progress = 0,
  error = null,
  onConfirm,
  onClose
}) {
  const texts = useArrangementTexts();
  const t = texts.render;
  const title = givenTitle || t.title;
  const [tailMode, setTailMode] = useState(() => renderSettings().tailMode);
  const [includeTrackEffects, setIncludeTrackEffects] = useState(() => renderSettings().includeTrackEffects);
  const [includeMasterEffects, setIncludeMasterEffects] = useState(() => renderSettings().includeMasterEffects);
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (isRendering) return true;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose?.();
        return true;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        onConfirm?.({
          tailMode,
          includeTrackEffects,
          includeMasterEffects
        });
        return true;
      }
      return false;
    };

    // Register at SYSTEM priority (100) so modal Escape/Enter always preempt Arrangement/Piano Roll
    ShortcutManager.registerContext('CONSOLIDATE_MODAL', SHORTCUT_PRIORITY.SYSTEM, { onKeyDown });
    return () => {
      ShortcutManager.unregisterContext('CONSOLIDATE_MODAL');
    };
  }, [isOpen, isRendering, tailMode, includeTrackEffects, includeMasterEffects, onConfirm, onClose]);

  if (!isOpen) return null;

  const handleSubmit = () => {
    if (isRendering) return;
    onConfirm?.({
      tailMode,
      includeTrackEffects,
      includeMasterEffects
    });
  };

  const modal = (
    <div
      className="consolidate-modal-backdrop"
      onMouseDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget && !isRendering) {
          onClose?.();
        }
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="consolidate-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="consolidate-modal-header">
          <div className="consolidate-modal-title-wrap">
            <AudioWaveform size={15} className="consolidate-modal-icon" />
            <div>
              <h3 className="consolidate-modal-title">{title}</h3>
              {subtitle && <div className="consolidate-modal-subtitle">{subtitle}</div>}
            </div>
          </div>
          <button
            type="button"
            className="consolidate-modal-close"
            onClick={() => !isRendering && onClose?.()}
            disabled={isRendering}
            title={t.close}
          >
            <X size={14} />
          </button>
        </div>

        <div className="consolidate-modal-body">
          {/* Tail Mode */}
          <div className="consolidate-field">
            <label className="consolidate-label">{t.tail}</label>
            <div className="consolidate-tail-grid">
              {TAIL_MODES.map(id => (
                <button
                  key={id}
                  type="button"
                  className={`consolidate-tail-btn ${tailMode === id ? 'active' : ''}`}
                  onClick={() => setTailMode(id)}
                  disabled={isRendering}
                >
                  <span className="consolidate-tail-name">{t.tails[id][0]}</span>
                  <span className="consolidate-tail-sub">{t.tails[id][1]}</span>
                </button>
              ))}
            </div>
          </div>

          {/* FX & Fidelity Checkboxes */}
          <div className="consolidate-field">
            <label className="consolidate-label">{t.sound}</label>
            <div className="consolidate-checks">
              <label className="consolidate-check">
                <input
                  type="checkbox"
                  checked={includeTrackEffects}
                  onChange={(e) => setIncludeTrackEffects(e.target.checked)}
                  disabled={isRendering}
                />
                <span>
                  <strong>{t.trackFx}</strong>
                  <small>{t.trackFxHint}</small>
                </span>
              </label>

              <label className="consolidate-check">
                <input
                  type="checkbox"
                  checked={includeMasterEffects}
                  onChange={(e) => setIncludeMasterEffects(e.target.checked)}
                  disabled={isRendering}
                />
                <span>
                  <strong>{t.masterFx}</strong>
                  <small>{t.masterFxHint}</small>
                </span>
              </label>

            </div>
          </div>

          {error && (
            <div className="consolidate-error">{error}</div>
          )}

          {isRendering && (
            <div className="consolidate-progress">
              <div className="consolidate-progress-bar">
                <div
                  className="consolidate-progress-fill"
                  style={{ width: `${Math.max(12, Math.round(progress * 100))}%` }}
                />
              </div>
              <span className="consolidate-progress-label">
                {t.progress(Math.round(progress * 100))}
              </span>
            </div>
          )}
        </div>

        <div className="consolidate-modal-footer">
          <button
            type="button"
            className="consolidate-btn consolidate-btn--ghost"
            onClick={() => !isRendering && onClose?.()}
            disabled={isRendering}
          >
            {t.cancel}
          </button>
          <button
            type="button"
            className="consolidate-btn consolidate-btn--primary"
            onClick={handleSubmit}
            disabled={isRendering}
          >
            {isRendering ? (
              <>
                <Loader2 size={13} className="consolidate-spin" />
                <span>{texts.rendering}</span>
              </>
            ) : (
              <>
                <span>{texts.toAudio}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(modal, document.body);
  }
  return modal;
}

export default ConsolidateModal;
