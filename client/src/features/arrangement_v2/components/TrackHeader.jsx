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
import { Checkbox } from '@/components/controls/base/Checkbox';
import { GripVertical, Volume2, VolumeX, Headphones, Lock, Copy, Trash2 } from 'lucide-react';
import { TRACK_COLORS, useArrangementStore } from '@/store/useArrangementStore';
import { useLocale } from '@/store/useLocaleStore';
import { bulkKey, bulkSwitch } from '@/lib/ui/bulkSwitch';
import { useArrangementTexts } from '../arrangementTexts';
import { TrackLevels } from './TrackLevels';
import './TrackHeader.css';

export function TrackHeader({
  track,
  sound, // the fader it has in its hand, see trackSound.js
  index,
  height = 80,
  onUpdate,
  onDoubleClick,
  onDelete,
  onDuplicate,
  onReorder,
  onMenu,
  canDelete = true,
  isSelected = false
}) {
  const t = useArrangementTexts().track;
  const { t: say } = useLocale();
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
  const { soloTrackAlone, clearTrackSolo, hearAllTracks } = useArrangementStore.getState();
  const only = () => soloTrackAlone(track.id);
  const mute = bulkSwitch({ toggle: () => onUpdate?.({ muted: !track.muted }), only, all: hearAllTracks });
  const solo = bulkSwitch({ toggle: () => onUpdate?.({ solo: !track.solo }), only, all: clearTrackSolo });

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
      onContextMenu={(e) => {
        if (isEditing || !onMenu) return; // the text field has its own
        e.preventDefault();
        e.stopPropagation();
        onMenu(e, { rename: () => handleNameDoubleClick(e) });
      }}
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
            {...mute}
            variant="default"
            size="sm"
            className="arr-v2-track-btn arr-v2-track-btn--mute"
            title={`${track.muted ? t.unmute : t.mute}\n${say('mixer.muteHint', { key: bulkKey() })}`}
          >
            {track.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </Button>
          <Button
            active={track.solo}
            {...solo}
            variant="default"
            size="sm"
            className="arr-v2-track-btn arr-v2-track-btn--solo"
            title={`${track.solo ? t.unsolo : t.solo}\n${say('mixer.soloHint', { key: bulkKey() })}`}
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

        <TrackLevels track={track} sound={sound} onUpdate={onUpdate} />
      </div>
    </div>
  );
}

export default TrackHeader;
