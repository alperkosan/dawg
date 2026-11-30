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
import './ConsolidateModal.css';

const TAIL_OPTIONS = [
  { id: 'leave', label: 'Kuyruğu Koru', sub: 'Leave remainder (Reverb/Delay)' },
  { id: 'cut', label: 'Tam Kes', sub: 'Cut remainder (Grid boyutu)' },
  { id: 'wrap', label: "Loop'a Sar", sub: 'Wrap remainder (Kesintisiz loop)' }
];

export function ConsolidateModal({
  isOpen,
  targetType = 'clips', // 'clips' | 'track' | 'pattern'
  title = 'Audio Clip\'e Çevir',
  subtitle = '',
  defaultPlacement = 'replace',
  isRendering = false,
  progress = 0,
  error = null,
  onConfirm,
  onClose
}) {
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
            title="Kapat (Esc)"
          >
            <X size={14} />
          </button>
        </div>

        <div className="consolidate-modal-body">
          {/* Tail Mode */}
          <div className="consolidate-field">
            <label className="consolidate-label">Kuyruk Modu (Tail)</label>
            <div className="consolidate-tail-grid">
              {TAIL_OPTIONS.map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  className={`consolidate-tail-btn ${tailMode === opt.id ? 'active' : ''}`}
                  onClick={() => setTailMode(opt.id)}
                  disabled={isRendering}
                >
                  <span className="consolidate-tail-name">{opt.label}</span>
                  <span className="consolidate-tail-sub">{opt.sub}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Placement (for clips / track) */}
          {targetType !== 'pattern' && (
            <div className="consolidate-field">
              <label className="consolidate-label">Yerleşim</label>
              <div className="consolidate-seg-row">
                <button
                  type="button"
                  className={`consolidate-seg-btn ${placement === 'replace' ? 'active' : ''}`}
                  onClick={() => setPlacement('replace')}
                  disabled={isRendering}
                >
                  Yerine Koy (1-Tık Unfreeze)
                </button>
                <button
                  type="button"
                  className={`consolidate-seg-btn ${placement === 'mute_and_new_track' ? 'active' : ''}`}
                  onClick={() => setPlacement('mute_and_new_track')}
                  disabled={isRendering}
                >
                  Orijinalleri Sustur + Yeni Track
                </button>
              </div>
            </div>
          )}

          {/* Track Start Range (for track consolidation) */}
          {targetType === 'track' && (
            <div className="consolidate-field">
              <label className="consolidate-label">Başlangıç Aralığı</label>
              <div className="consolidate-seg-row">
                <button
                  type="button"
                  className={`consolidate-seg-btn ${rangeMode === 'clips' ? 'active' : ''}`}
                  onClick={() => setRangeMode('clips')}
                  disabled={isRendering}
                >
                  Track Başından (İlk Clip)
                </button>
                <button
                  type="button"
                  className={`consolidate-seg-btn ${rangeMode === 'song_start' ? 'active' : ''}`}
                  onClick={() => setRangeMode('song_start')}
                  disabled={isRendering}
                >
                  Şarkı Başından (Bar 1)
                </button>
              </div>
            </div>
          )}

          {/* FX & Fidelity Checkboxes */}
          <div className="consolidate-field">
            <label className="consolidate-label">Ses & Efektler (1:1 Headroom)</label>
            <div className="consolidate-checks">
              <label className="consolidate-check">
                <input
                  type="checkbox"
                  checked={includeTrackEffects}
                  onChange={(e) => setIncludeTrackEffects(e.target.checked)}
                  disabled={isRendering}
                />
                <span>
                  <strong>Kanal Efektlerini Dahil Et (Insert FX)</strong>
                  <small>Synth + Mixer efektlerini audio'ya işler, CPU yükünü düşürür</small>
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
                  <strong>Master Efektlerini Dahil Et</strong>
                  <small>1:1 çalma için kapalı önerilir (Master Limiter iki kez uygulanmaz)</small>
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
                    <strong>Timeline'daki tüm kopyaları değiştir</strong>
                    <small>Bu pattern'in tüm kopyalarını tek ortak audio clip ile değiştirir (Unfreeze destekli)</small>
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
                1:1 offline render alınıyor... {Math.round(progress * 100)}%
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
            İptal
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
                <span>Render Alınıyor...</span>
              </>
            ) : (
              <>
                <Snowflake size={13} />
                <span>Audio'ya Çevir</span>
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
