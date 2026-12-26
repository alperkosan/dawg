import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MARKER_COLORS } from '@/lib/utils/markers';
import './MarkerEditor.css';

/**
 * Name and colour of a marker, next to its tag. Whatever closes it keeps the name that was typed, only Escape
 * leaves it as it was.
 * @param at { x, y } on screen; @param place where the marker stands, as text
 */
export function MarkerEditor({ marker, at, place, texts, onChange, onJump, onRemove, onClose }) {
  const [draft, setDraft] = useState(marker.label || '');
  const inputRef = useRef(null);
  const boxRef = useRef(null);

  useEffect(() => {
    inputRef.current.focus();
    inputRef.current.select();
  }, []);

  const keep = () => {
    const name = draft.trim();
    if (name && name !== marker.label) onChange({ label: name });
  };
  const close = () => {
    keep();
    onClose();
  };

  const latest = useRef(close);
  useLayoutEffect(() => { latest.current = close; });
  useEffect(() => {
    const outside = (e) => {
      if (boxRef.current?.contains(e.target)) return;
      latest.current();
      // This press only puts the name away; it must not draw a note or a clip as well
      if (e.target instanceof HTMLCanvasElement) e.stopPropagation();
    };
    window.addEventListener('mousedown', outside, true);
    return () => window.removeEventListener('mousedown', outside, true);
  }, []);

  return createPortal(
    <div
      ref={boxRef}
      className="marker-editor"
      style={{ left: Math.max(8, Math.min(at.x, window.innerWidth - 240)), top: Math.max(8, Math.min(at.y + 8, window.innerHeight - 160)) }}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
    >
      <div className="marker-editor__head">
        <span>{texts.marker.title(place)}</span>
        <button type="button" onClick={close} title={texts.marker.close}>×</button>
      </div>
      <input
        ref={inputRef}
        type="text"
        value={draft}
        placeholder={texts.marker.name}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') close();
          else if (e.key === 'Escape') onClose();
        }}
      />
      <div className="marker-editor__colors">
        {MARKER_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            className={marker.color === color ? 'is-on' : ''}
            style={{ backgroundColor: color }}
            onClick={() => onChange({ color })}
            title={texts.colors[color]}
          />
        ))}
      </div>
      <div className="marker-editor__actions">
        <button type="button" onClick={() => { onJump(); close(); }}>{texts.marker.jump}</button>
        <button type="button" className="is-danger" onClick={() => { onRemove(); onClose(); }}>{texts.marker.remove}</button>
      </div>
    </div>,
    document.body
  );
}
