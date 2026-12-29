/**
 * 🎛️ CLIP INSPECTOR & STATUS BAR
 *
 * Docked bottom inspector bar for ArrangementV2:
 * - Single selected clip: inline rename, type badge, timing, gain dB, mute, color, Make Unique, Open Editor
 * - Multi-selection: batch mute, duplicate, color, delete
 * - Empty selection: studio summary & quick workflow shortcut hints
 */

import React, { useState, useEffect, useRef } from 'react';
import { Volume2, VolumeX, Copy, Trash2, Sparkles, Edit3, Music, Combine, Snowflake, Flame, Loader2, SlidersHorizontal } from 'lucide-react';
import { useArrangementTexts } from '../arrangementTexts';
import './ClipInspectorBar.css';

const INSPECTOR_COLORS = [
  '#4ecdc4', '#8b5cf6', '#f59e0b', '#ec4899',
  '#3b82f6', '#22c55e', '#f97316', '#ef4444'
];

function formatBarBeat(beats = 0) {
  const safe = Math.max(0, beats);
  const bar = Math.floor(safe / 4) + 1;
  const beat = Math.floor(safe % 4) + 1;
  const sub = Math.round((safe - Math.floor(safe)) * 4);
  return sub > 0 ? `${bar}:${beat}.${sub}` : `${bar}:${beat}`;
}

export function ClipInspectorBar({
  selectedClips = [],
  trackCount = 0,
  totalClips = 0,
  songLengthBars = 4,
  activeTool = 'select',
  focusRenameSignal = 0,
  isConsolidating = false,
  onUpdateClip,
  onToggleMute,
  onDuplicate,
  onDelete,
  onMakeUnique,
  onJoin,
  joinDisabled,
  onConsolidateQuick,
  onConsolidateOptions,
  onUnfreeze,
  onOpenEditor,
  onColorChange
}) {
  const texts = useArrangementTexts();
  const t = texts.inspector;
  const singleClip = selectedClips.length === 1 ? selectedClips[0] : null;
  const [nameDraft, setNameDraft] = useState(singleClip?.name || '');
  const nameInputRef = useRef(null);

  useEffect(() => {
    setNameDraft(singleClip?.name || '');
  }, [singleClip?.id, singleClip?.name]);

  useEffect(() => {
    if (focusRenameSignal > 0 && nameInputRef.current) {
      nameInputRef.current.focus();
      nameInputRef.current.select();
    }
  }, [focusRenameSignal]);

  const commitName = () => {
    if (!singleClip) return;
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== singleClip.name) {
      onUpdateClip?.(singleClip.id, { name: trimmed });
    } else {
      setNameDraft(singleClip.name || '');
    }
  };

  if (selectedClips.length === 0) {
    return (
      <div
        className="arr-v2-inspector-bar"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="arr-v2-inspector-group">
          <span className="arr-v2-inspector-stat">
            <strong>{trackCount}</strong> {t.tracks(trackCount)}
          </span>
          <span className="arr-v2-inspector-stat">
            <strong>{totalClips}</strong> {t.clips(totalClips)}
          </span>
          <span className="arr-v2-inspector-stat">
            <strong>{songLengthBars}</strong> {t.bars(songLengthBars)}
          </span>
          <span className="arr-v2-inspector-tool-pill">
            {t.tool}: {texts.tools[activeTool] || activeTool}
          </span>
        </div>

        <div className="arr-v2-inspector-hints">
          {t.hints.map(([keys, label]) => (
            <span key={label}>{keys.map(k => <kbd key={k}>{k}</kbd>)} {label}</span>
          ))}
        </div>
      </div>
    );
  }

  if (selectedClips.length > 1) {
    const anyMuted = selectedClips.some(c => c.muted);
    return (
      <div
        className="arr-v2-inspector-bar arr-v2-inspector-bar--active"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="arr-v2-inspector-group">
          <span className="arr-v2-inspector-badge">{t.selected(selectedClips.length)}</span>
          <button
            className={`arr-v2-inspector-btn ${anyMuted ? 'active' : ''}`}
            onClick={() => onToggleMute?.(selectedClips.map(c => c.id))}
            title={t.muteHint}
          >
            {anyMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
            <span>{anyMuted ? texts.unmute : texts.mute}</span>
          </button>
          <button
            className="arr-v2-inspector-btn"
            onClick={() => onDuplicate?.()}
            title={t.duplicateHint}
          >
            <Copy size={13} />
            <span>{texts.duplicate}</span>
          </button>
          <button
            className="arr-v2-inspector-btn"
            disabled={Boolean(joinDisabled) || isConsolidating}
            title={joinDisabled || t.joinHint}
            onClick={onJoin}
          >
            <Combine size={13} />
            <span>{t.join}</span>
          </button>
          {selectedClips.some(c => c.type !== 'automation') && (onConsolidateQuick || onConsolidateOptions) && (
            <button
              className="arr-v2-inspector-btn arr-v2-inspector-btn--freeze"
              disabled={isConsolidating}
              onClick={(e) => {
                if (e.shiftKey && onConsolidateOptions) {
                  onConsolidateOptions(selectedClips.map(c => c.id));
                } else {
                  onConsolidateQuick?.(selectedClips.map(c => c.id));
                }
              }}
              title={t.toAudioHint}
            >
              {isConsolidating ? <Loader2 size={13} className="arr-v2-spin" /> : <Snowflake size={13} />}
              <span>{isConsolidating ? texts.rendering : texts.toAudio}</span>
            </button>
          )}
          <button
            className="arr-v2-inspector-btn arr-v2-inspector-btn--danger"
            onClick={() => onDelete?.()}
            title={t.removeHint}
          >
            <Trash2 size={13} />
            <span>{texts.remove}</span>
          </button>
        </div>

        <div className="arr-v2-inspector-group">
          <div className="arr-v2-inspector-swatches">
            {INSPECTOR_COLORS.map(c => (
              <button
                key={c}
                className="arr-v2-inspector-swatch"
                style={{ backgroundColor: c }}
                onClick={() => onColorChange?.(c)}
                title={texts.colors[c]}
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Single clip selected
  const isAudio = singleClip.type === 'audio';
  const isAutomation = singleClip.type === 'automation';
  const isFrozen = Boolean(singleClip.isFrozen);
  const canUnfreeze = Boolean(isFrozen && singleClip.frozenSource);
  const gainVal = typeof singleClip.gain === 'number' ? singleClip.gain : 0;

  return (
    <div
      className="arr-v2-inspector-bar arr-v2-inspector-bar--active"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="arr-v2-inspector-group">
        <span className={`arr-v2-inspector-badge ${isFrozen ? 'frozen' : isAudio ? 'audio' : isAutomation ? 'automation' : 'pattern'}`}>
          {isFrozen ? t.frozen : isAudio ? t.audio : isAutomation ? t.automation : t.pattern}
        </span>

        <input
          ref={nameInputRef}
          type="text"
          className="arr-v2-inspector-name-input"
          value={nameDraft}
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commitName();
              e.target.blur();
            } else if (e.key === 'Escape') {
              setNameDraft(singleClip.name || '');
              e.target.blur();
            }
          }}
          title={t.renameHint}
        />

        <span className="arr-v2-inspector-metric" title={t.startHint}>
          {t.start} <strong>{formatBarBeat(singleClip.startTime)}</strong>
        </span>
        <span className="arr-v2-inspector-metric" title={t.durationHint}>
          {t.duration} <strong>{texts.span(Number(singleClip.duration || 0))}</strong>
        </span>

        {isAudio && (
          <label className="arr-v2-inspector-gain" title={t.gainHint}>
            <span>{t.gain}</span>
            <input
              type="range"
              min={-18}
              max={12}
              step={0.5}
              value={gainVal}
              onChange={(e) => onUpdateClip?.(singleClip.id, { gain: parseFloat(e.target.value) })}
            />
            <strong>{gainVal > 0 ? `+${gainVal.toFixed(1)}` : gainVal.toFixed(1)}dB</strong>
          </label>
        )}
      </div>

      <div className="arr-v2-inspector-group">
        <div className="arr-v2-inspector-swatches">
          {INSPECTOR_COLORS.map(c => (
            <button
              key={c}
              className={`arr-v2-inspector-swatch ${singleClip.color === c ? 'selected' : ''}`}
              style={{ backgroundColor: c }}
              onClick={() => onColorChange?.(c)}
              title={texts.colors[c]}
            />
          ))}
        </div>

        <button
          className={`arr-v2-inspector-btn ${singleClip.muted ? 'active' : ''}`}
          onClick={() => onToggleMute?.([singleClip.id])}
          title={t.muteHint}
        >
          {singleClip.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
          <span>{singleClip.muted ? texts.unmute : texts.mute}</span>
        </button>

        {isAutomation && <span className="arr-v2-inspector-metric">{t.curveHint}</span>}
        {!isAudio && !isAutomation && (
          <button
            className="arr-v2-inspector-btn"
            onClick={() => onMakeUnique?.(singleClip.id)}
            title={t.uniqueHint}
          >
            <Sparkles size={13} />
            <span>{texts.makeUnique}</span>
          </button>
        )}

        {canUnfreeze && onUnfreeze ? (
          <button
            className="arr-v2-inspector-btn arr-v2-inspector-btn--unfreeze"
            disabled={isConsolidating}
            onClick={() => onUnfreeze(singleClip.id)}
            title={t.toPatternHint}
          >
            <Flame size={13} />
            <span>{texts.toPattern}</span>
          </button>
        ) : !isAutomation && (onConsolidateQuick || onConsolidateOptions) && (
          <button
            className="arr-v2-inspector-btn arr-v2-inspector-btn--freeze"
            disabled={isConsolidating}
            onClick={(e) => {
              if (e.shiftKey && onConsolidateOptions) {
                onConsolidateOptions([singleClip.id]);
              } else {
                onConsolidateQuick?.([singleClip.id]);
              }
            }}
            title={t.toAudioHint}
          >
            {isConsolidating ? <Loader2 size={13} className="arr-v2-spin" /> : <Snowflake size={13} />}
            <span>{isConsolidating ? texts.rendering : texts.toAudio}</span>
          </button>
        )}

        {/* The tempo has no window of its own */}
        {!(isAutomation && singleClip.target.kind === 'song') && <button
          className="arr-v2-inspector-btn arr-v2-inspector-btn--accent"
          onClick={() => onOpenEditor?.(singleClip)}
          title={isAudio ? t.openSampleHint : isAutomation ? t.openControlHint : t.openNotesHint}
        >
          {isAudio ? <Edit3 size={13} /> : isAutomation ? <SlidersHorizontal size={13} /> : <Music size={13} />}
          <span>{isAudio ? t.openSample : isAutomation ? t.openControl : t.openNotes}</span>
        </button>}

        <button
          className="arr-v2-inspector-btn arr-v2-inspector-btn--danger"
          onClick={() => onDelete?.()}
          title={t.removeHint}
        >
          <Trash2 size={13} />
        </button>
      </div>
    </div>
  );
}

export default ClipInspectorBar;
