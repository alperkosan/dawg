/**
 * 🎛️ CLIP INSPECTOR & STATUS BAR
 *
 * Docked bottom inspector bar for ArrangementV2:
 * - Single selected clip: inline rename, type badge, timing, gain dB, mute, color, Make Unique, Open Editor
 * - Multi-selection: batch mute, duplicate, color, delete
 * - Empty selection: studio summary & quick workflow shortcut hints
 */

import React, { useState, useEffect, useRef } from 'react';
import { Volume2, VolumeX, Copy, Trash2, Sparkles, Edit3, Music, Snowflake, Flame, Loader2 } from 'lucide-react';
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
  onConsolidateQuick,
  onConsolidateOptions,
  onUnfreeze,
  onOpenEditor,
  onColorChange
}) {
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
            <strong>{trackCount}</strong> Tracks
          </span>
          <span className="arr-v2-inspector-sep">·</span>
          <span className="arr-v2-inspector-stat">
            <strong>{totalClips}</strong> Clips
          </span>
          <span className="arr-v2-inspector-sep">·</span>
          <span className="arr-v2-inspector-stat">
            <strong>{songLengthBars}</strong> Bars
          </span>
          <span className="arr-v2-inspector-sep">·</span>
          <span className="arr-v2-inspector-tool-pill">
            Tool: {activeTool.toUpperCase()}
          </span>
        </div>

        <div className="arr-v2-inspector-hints">
          <span><kbd>1-4</kbd> Tools</span>
          <span><kbd>Esc</kbd> Select</span>
          <span><kbd>Ctrl+Alt+C</kbd> Consolidate</span>
          <span><kbd>G</kbd>/<kbd>[ ]</kbd> Grid</span>
          <span><kbd>Alt+Drag</kbd> Clone</span>
          <span><kbd>R-Drag</kbd> Erase</span>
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
          <span className="arr-v2-inspector-badge">{selectedClips.length} CLIPS</span>
          <button
            className={`arr-v2-inspector-btn ${anyMuted ? 'active' : ''}`}
            onClick={() => onToggleMute?.(selectedClips.map(c => c.id))}
            title="Toggle Mute (M)"
          >
            {anyMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
            <span>{anyMuted ? 'Unmute' : 'Mute'}</span>
          </button>
          <button
            className="arr-v2-inspector-btn"
            onClick={() => onDuplicate?.()}
            title="Duplicate (Ctrl+D)"
          >
            <Copy size={13} />
            <span>Duplicate</span>
          </button>
          {(onConsolidateQuick || onConsolidateOptions) && (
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
              title="Seçili klipleri tek 1:1 Audio Clip'e birleştir (Ctrl+Alt+C · Shift+Tık: Ayarlar)"
            >
              {isConsolidating ? <Loader2 size={13} className="arr-v2-spin" /> : <Snowflake size={13} />}
              <span>{isConsolidating ? 'Rendering...' : 'Consolidate'}</span>
            </button>
          )}
          <button
            className="arr-v2-inspector-btn arr-v2-inspector-btn--danger"
            onClick={() => onDelete?.()}
            title="Delete (Del)"
          >
            <Trash2 size={13} />
            <span>Delete</span>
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
                title={`Color ${c}`}
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Single clip selected
  const isAudio = singleClip.type === 'audio';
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
        <span className={`arr-v2-inspector-badge ${isFrozen ? 'frozen' : isAudio ? 'audio' : 'pattern'}`}>
          {isFrozen ? '❄ FROZEN' : isAudio ? 'AUDIO' : 'PATTERN'}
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
          title="Rename clip (F2)"
        />

        <span className="arr-v2-inspector-metric" title="Start Bar:Beat">
          Pos <strong>{formatBarBeat(singleClip.startTime)}</strong>
        </span>
        <span className="arr-v2-inspector-metric" title="Clip Duration">
          Len <strong>{Number(singleClip.duration || 0).toFixed(2)}b</strong>
        </span>

        {isAudio && (
          <label className="arr-v2-inspector-gain" title="Clip Gain (dB)">
            <span>Gain</span>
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
              title={`Color ${c}`}
            />
          ))}
        </div>

        <button
          className={`arr-v2-inspector-btn ${singleClip.muted ? 'active' : ''}`}
          onClick={() => onToggleMute?.([singleClip.id])}
          title="Mute / Unmute Clip (M)"
        >
          {singleClip.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
          <span>{singleClip.muted ? 'Muted' : 'Mute'}</span>
        </button>

        {!isAudio && (
          <button
            className="arr-v2-inspector-btn"
            onClick={() => onMakeUnique?.(singleClip.id)}
            title="Clone underlying pattern so edits only affect this clip"
          >
            <Sparkles size={13} />
            <span>Make Unique</span>
          </button>
        )}

        {canUnfreeze && onUnfreeze ? (
          <button
            className="arr-v2-inspector-btn arr-v2-inspector-btn--unfreeze"
            disabled={isConsolidating}
            onClick={() => onUnfreeze(singleClip.id)}
            title="Orijinal MIDI pattern clip'ini 1:1 geri getir (Unfreeze)"
          >
            <Flame size={13} />
            <span>Unfreeze</span>
          </button>
        ) : (onConsolidateQuick || onConsolidateOptions) && (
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
            title="1:1 Audio Clip'e çevir ve CPU rahatlat (Ctrl+Alt+C · Shift+Tık: Ayarlar)"
          >
            {isConsolidating ? <Loader2 size={13} className="arr-v2-spin" /> : <Snowflake size={13} />}
            <span>{isConsolidating ? 'Rendering...' : 'Audio\'ya Çevir'}</span>
          </button>
        )}

        <button
          className="arr-v2-inspector-btn arr-v2-inspector-btn--accent"
          onClick={() => onOpenEditor?.(singleClip)}
          title={isAudio ? 'Open Sample Editor' : 'Edit Pattern in Piano Roll'}
        >
          {isAudio ? <Edit3 size={13} /> : <Music size={13} />}
          <span>{isAudio ? 'Sample' : 'Piano Roll'}</span>
        </button>

        <button
          className="arr-v2-inspector-btn arr-v2-inspector-btn--danger"
          onClick={() => onDelete?.()}
          title="Delete (Del)"
        >
          <Trash2 size={13} />
        </button>
      </div>
    </div>
  );
}

export default ClipInspectorBar;
