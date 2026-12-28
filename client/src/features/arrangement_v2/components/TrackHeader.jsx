/**
 * 🎛️ TRACK HEADER
 *
 * Individual track header with controls
 * - Track name, color indicator
 * - Mute, solo, lock buttons
 * - Volume and pan controls (compact)
 * - Double-click to rename
 * - Drag handle for reordering
 * 
 * ✅ PHASE 2: Design Consistency - Using component library
 */

import React, { useState, useRef, useEffect } from 'react';
// ✅ PHASE 2: Design Consistency - Using component library
import { Button } from '@/components/controls/base/Button';
import { Toggle } from '@/components/controls/base/Toggle';
import { Slider } from '@/components/controls/base/Slider';
import { Checkbox } from '@/components/controls/base/Checkbox';
import { GripVertical, Volume2, VolumeX, Headphones, Lock, Copy, Trash2, Snowflake, Flame, Loader2 } from 'lucide-react';
import { TRACK_COLORS } from '@/store/useArrangementStore';
import { useArrangementTexts } from '../arrangementTexts';
import './TrackHeader.css';

export function TrackHeader({
  track,
  index,
  height = 80,
  onUpdate,
  onDoubleClick,
  onDelete,
  onDuplicate,
  onReorder,
  onConsolidateTrack,
  onUnfreezeTrack,
  hasClips = false,
  isTrackFrozen = false,
  isConsolidating = false,
  canDelete = true,
  isSelected = false
}) {
  const t = useArrangementTexts().track;
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(track.name);
  const [isDragOver, setIsDragOver] = useState(false);
  const inputRef = useRef(null);

  // Focus input when editing starts
  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  // ✅ PHASE 2: Color picker removed - tracks use alternating dark-light backgrounds

  // Handle name edit
  const handleNameDoubleClick = (e) => {
    e.stopPropagation();
    setIsEditing(true);
    setEditValue(track.name);
  };

  const handleNameSubmit = () => {
    if (editValue.trim() && editValue !== track.name) {
      onUpdate?.({ name: editValue.trim() });
    }
    setIsEditing(false);
  };

  const handleNameKeyDown = (e) => {
    if (e.key === 'Enter') {
      handleNameSubmit();
    } else if (e.key === 'Escape') {
      setIsEditing(false);
      setEditValue(track.name);
    }
  };

  // Toggle buttons
  const toggleMute = (e) => {
    e.stopPropagation();
    onUpdate?.({ muted: !track.muted });
  };

  const toggleSolo = (e) => {
    e.stopPropagation();
    onUpdate?.({ solo: !track.solo });
  };

  const toggleLock = (e) => {
    e.stopPropagation();
    onUpdate?.({ locked: !track.locked });
  };

  // ✅ PHASE 2: Color picker handlers removed - tracks use alternating dark-light backgrounds

  const cycleTrackColor = (e) => {
    e.stopPropagation();
    const curIdx = TRACK_COLORS.indexOf(track.color);
    const nextColor = TRACK_COLORS[(curIdx + 1) % TRACK_COLORS.length];
    onUpdate?.({ color: nextColor });
  };

  const trackClassName = index % 2 === 0 ? 'track-even' : 'track-odd';
  const trackColor = track.color || TRACK_COLORS[index % TRACK_COLORS.length];

  return (
    <div
      className={`arr-v2-track-header ${trackClassName} ${isSelected ? 'selected' : ''} ${track.locked ? 'locked' : ''} ${isDragOver ? 'drag-over' : ''}`}
      style={{ height: `${height}px` }}
      onDoubleClick={onDoubleClick}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('application/x-dawg-track-index')) {
          e.preventDefault();
          setIsDragOver(true);
        }
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        setIsDragOver(false);
        const fromRaw = e.dataTransfer.getData('application/x-dawg-track-index');
        if (fromRaw !== '') {
          e.preventDefault();
          e.stopPropagation();
          const fromIndex = parseInt(fromRaw, 10);
          if (!Number.isNaN(fromIndex) && fromIndex !== index) {
            onReorder?.(fromIndex, index);
          }
        }
      }}
    >
      {/* Left color accent stripe (click to cycle color) */}
      <div
        className="arr-v2-track-color-stripe"
        style={{ backgroundColor: trackColor }}
        onClick={cycleTrackColor}
        title={t.color}
      />

      {/* Main content */}
      <div className="arr-v2-track-content">
        {/* Track name row + non-overlapping inline micro actions */}
        <div className="arr-v2-track-name-container">
          <div className="arr-v2-track-name-row">
            {isEditing ? (
              <input
                ref={inputRef}
                type="text"
                className="arr-v2-track-name-input"
                value={editValue}
                onChange={(e) => setEditValue(e.target.value)}
                onBlur={handleNameSubmit}
                onKeyDown={handleNameKeyDown}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
              />
            ) : (
              <div
                className="arr-v2-track-name"
                onDoubleClick={handleNameDoubleClick}
                title={t.rename(track.name)}
              >
                {track.name}
              </div>
            )}

            {!isEditing && (
              <div className="arr-v2-track-top-actions">
                {isTrackFrozen && onUnfreezeTrack ? (
                  <button
                    type="button"
                    className="arr-v2-track-micro-btn arr-v2-track-micro-btn--unfreeze"
                    disabled={isConsolidating}
                    onClick={(e) => { e.stopPropagation(); onUnfreezeTrack(); }}
                    title={t.toPatterns}
                  >
                    <Flame size={11} />
                  </button>
                ) : hasClips && onConsolidateTrack ? (
                  <button
                    type="button"
                    className="arr-v2-track-micro-btn arr-v2-track-micro-btn--freeze"
                    disabled={isConsolidating}
                    onClick={(e) => {
                      e.stopPropagation();
                      onConsolidateTrack(e.shiftKey);
                    }}
                    title={t.toAudio}
                  >
                    {isConsolidating ? <Loader2 size={11} className="arr-v2-spin" /> : <Snowflake size={11} />}
                  </button>
                ) : null}
                {onDuplicate && (
                  <button
                    type="button"
                    className="arr-v2-track-micro-btn"
                    onClick={(e) => { e.stopPropagation(); onDuplicate(); }}
                    title={t.duplicate}
                  >
                    <Copy size={11} />
                  </button>
                )}
                {onDelete && canDelete && (
                  <button
                    type="button"
                    className="arr-v2-track-micro-btn arr-v2-track-micro-btn--danger"
                    onClick={(e) => { e.stopPropagation(); onDelete(); }}
                    title={t.remove}
                  >
                    <Trash2 size={11} />
                  </button>
                )}
                <div
                  className="arr-v2-track-drag-handle"
                  draggable
                  onDragStart={(e) => {
                    e.stopPropagation();
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('application/x-dawg-track-index', String(index));
                  }}
                  title={t.reorder}
                >
                  <GripVertical size={13} />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Control buttons - ✅ PHASE 2: Using Button component from library */}
        <div className="arr-v2-track-buttons">
          <Button
            active={track.muted}
            onClick={toggleMute}
            variant="default"
            size="sm"
            className="arr-v2-track-btn arr-v2-track-btn--mute"
            title={track.muted ? t.unmute : t.mute}
          >
            {track.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </Button>
          <Button
            active={track.solo}
            onClick={toggleSolo}
            variant="default"
            size="sm"
            className="arr-v2-track-btn arr-v2-track-btn--solo"
            title={track.solo ? t.unsolo : t.solo}
          >
            <Headphones size={14} />
          </Button>
          <Button
            active={track.locked}
            onClick={toggleLock}
            variant="default"
            size="sm"
            className="arr-v2-track-btn"
            title={track.locked ? t.unlock : t.lock}
          >
            <Lock size={14} />
          </Button>
        </div>

        {/* Volume control - ✅ PHASE 2: Using component library Slider */}
        <div className="arr-v2-track-control arr-v2-track-control--volume">
          <label className="arr-v2-track-control-label">{t.volume}</label>
          <Slider
            value={track.volume}
            min={0}
            max={2}
            step={0.01}
            onChange={(value) => onUpdate?.({ volume: value })}
            width={60}
            showValue={false}
            wheel={false}
            precision={0}
            variant="default"
            className="arr-v2-track-volume-slider"
          />
          <span className="arr-v2-track-control-value">
            {Math.round(track.volume * 100)}%
          </span>
        </div>

        {/* Pan control - ✅ PHASE 2: Using component library Slider (bipolar) */}
        <div className="arr-v2-track-control arr-v2-track-control--pan">
          <label className="arr-v2-track-control-label">{t.pan}</label>
          <Slider
            value={track.pan}
            min={-1}
            max={1}
            step={0.01}
            bipolar={true}
            onChange={(value) => onUpdate?.({ pan: value })}
            width={60}
            showValue={false}
            wheel={false}
            precision={0}
            variant="default"
            className="arr-v2-track-pan-slider"
          />
          <span className="arr-v2-track-control-value">
            {track.pan === 0 ? 'C' : track.pan > 0 ? `R${Math.round(track.pan * 100)}` : `L${Math.abs(Math.round(track.pan * 100))}`}
          </span>
        </div>
      </div>
    </div>
  );
}

export default TrackHeader;
