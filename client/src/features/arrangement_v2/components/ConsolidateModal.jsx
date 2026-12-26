/**
 * ❄️ CONSOLIDATE MODAL (FL Studio-Style Render & Replace Dialog)
 *
 * Compact, keyboard-friendly options dialog triggered via Ctrl+Alt+C
 * or "Consolidate Options..." for clips, tracks, and patterns.
 */

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Snowflake, X, Loader2 } from 'lucide-react';
import { DEFAULT_CONSOLIDATION_OPTIONS } from '@/lib/audio/ConsolidationService';
import ShortcutManager, { SHORTCUT_PRIORITY } from '@/lib/core/ShortcutManager';
import { useArrangementTexts } from '../arrangementTexts';
import './ConsolidateModal.css';

const TAIL_MODES = ['leave', 'cut', 'wrap'];

export function ConsolidateModal({
  isOpen,
  targetType = 'clips', // 'clips' | 'track' | 'pattern'
  title: givenTitle,
  subtitle = '',
  defaultPlacement = 'replace',
  isRendering = false,
  progress = 0,
  error = null,
  onConfirm,
  onClose
}) {
  const texts = useArrangementTexts();
  const t = texts.render;
  const title = givenTitle || t.title;
  const [tailMode, setTailMode] = useState(DEFAULT_CONSOLIDATION_OPTIONS.tailMode);
  const [includeTrackEffects, setIncludeTrackEffects] = useState(true);
  const [includeMasterEffects, setIncludeMasterEffects] = useState(false);
  const [placement, setPlacement] = useState(defaultPlacement);
  const [rangeMode, setRangeMode] = useState('clips');
  const [replaceInstances, setReplaceInstances] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setPlacement(defaultPlacement);
    }
  }, [isOpen, defaultPlacement]);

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
          includeMasterEffects,
          placement,
          rangeMode,
          replaceInstances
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
  }, [isOpen, isRendering, tailMode, includeTrackEffects, includeMasterEffects, placement, rangeMode, replaceInstances, onConfirm, onClose]);

  if (!isOpen) return null;

  const handleSubmit = () => {
    if (isRendering) return;
    onConfirm?.({
      tailMode,
      includeTrackEffects,
      includeMasterEffects,
      placement,
      rangeMode,
      replaceInstances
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
            <Snowflake size={15} className="consolidate-modal-icon" />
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

          {/* Placement (for clips / track) */}
          {targetType !== 'pattern' && (
            <div className="consolidate-field">
              <label className="consolidate-label">{t.placement}</label>
              <div className="consolidate-seg-row">
                <button
                  type="button"
                  className={`consolidate-seg-btn ${placement === 'replace' ? 'active' : ''}`}
                  onClick={() => setPlacement('replace')}
                  disabled={isRendering}
                >
                  {t.replace}
                </button>
                <button
                  type="button"
                  className={`consolidate-seg-btn ${placement === 'mute_and_new_track' ? 'active' : ''}`}
                  onClick={() => setPlacement('mute_and_new_track')}
                  disabled={isRendering}
                >
                  {t.newTrack}
                </button>
              </div>
            </div>
          )}

          {/* Track Start Range (for track consolidation) */}
          {targetType === 'track' && (
            <div className="consolidate-field">
              <label className="consolidate-label">{t.range}</label>
              <div className="consolidate-seg-row">
                <button
                  type="button"
                  className={`consolidate-seg-btn ${rangeMode === 'clips' ? 'active' : ''}`}
                  onClick={() => setRangeMode('clips')}
                  disabled={isRendering}
                >
                  {t.fromClip}
                </button>
                <button
                  type="button"
                  className={`consolidate-seg-btn ${rangeMode === 'song_start' ? 'active' : ''}`}
                  onClick={() => setRangeMode('song_start')}
                  disabled={isRendering}
                >
                  {t.fromSong}
                </button>
              </div>
            </div>
          )}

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

              {targetType === 'pattern' && (
                <label className="consolidate-check">
                  <input
                    type="checkbox"
                    checked={replaceInstances}
                    onChange={(e) => setReplaceInstances(e.target.checked)}
                    disabled={isRendering}
                  />
                  <span>
                    <strong>{t.everywhere}</strong>
                    <small>{t.everywhereHint}</small>
                  </span>
                </label>
              )}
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
                <Snowflake size={13} />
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
