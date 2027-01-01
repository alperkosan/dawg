/**
 * PROFESSIONAL STUDIO SLIDER CONTROL (LinearSlider)
 *
 * Features:
 * - Fluid responsive width ('100%' default) so it never overflows panels/drawers
 * - Supports both `formatValue` and `valueFormatter`
 * - Logarithmic scaling (for frequency/Hz) + power curve scaling (for ms envelopes starting at 0)
 * - Bipolar center-origin fill & optional center detent snap
 * - Step quantization, Shift fine-tune, mouse-wheel nudge, double-click reset
 * - Click numeric value readout to type an exact number
 */

import React, { useRef, useCallback, useEffect, useState } from 'react';
import { wheelTurn } from '@/lib/ui/wheelTurn';
import { followTouch, isTouchEcho } from '@/lib/ui/touchDrag';
import { useControlTheme } from '../useControlTheme';
import { CURSORS } from '@/lib/ui/cursorSystem';

export const Slider = ({
  label,
  value = 0,
  min = 0,
  max = 100,
  step,
  defaultValue,
  onChange,
  onChangeEnd,

  orientation = 'horizontal',
  bipolar = false,
  logarithmic = false,
  curve = 1, // >1 gives fine precision near min even when min === 0 (e.g., 2.2 for ms envelopes)
  showTicks = false,
  tickValues = [],
  centerDetent = false,
  ghostValue,
  showGhostValue = true,
  color,
  category,
  valueFormatter,
  formatValue: formatValueProp,

  width = '100%',
  height = 180,
  variant = 'default',
  disabled = false,
  showValue = true,
  wheel = true, // false in a list that scrolls: the wheel would turn what happens to pass under the pointer
  unit = '',
  precision = 0,
  className = '',
}) => {
  const { colors } = useControlTheme(variant, category);

  const trackRef = useRef(null);
  const rafRef = useRef(null);
  const latestPosRef = useRef(0);
  const shiftRef = useRef(false);
  const onChangeRef = useRef(onChange);
  const onChangeEndRef = useRef(onChangeEnd);

  const [isEditingValue, setIsEditingValue] = useState(false);
  const [editDraft, setEditDraft] = useState('');

  useEffect(() => {
    onChangeRef.current = onChange;
    onChangeEndRef.current = onChangeEnd;
  }, [onChange, onChangeEnd]);

  const sliderColor = color || colors.fill;
  const formatter = valueFormatter || formatValueProp;

  const quantize = useCallback(
    (val) => {
      const clamped = Math.max(min, Math.min(max, val));
      if (typeof step === 'number' && step > 0) {
        const snapped = Math.round((clamped - min) / step) * step + min;
        return Math.max(min, Math.min(max, Number(snapped.toFixed(6))));
      }
      return clamped;
    },
    [min, max, step]
  );

  // Value -> 0..100% track position
  const valueToPosition = useCallback(
    (val) => {
      const safeVal = Number.isFinite(val) ? Math.max(min, Math.min(max, val)) : min;
      let normalized = 0;

      if (logarithmic && min > 0 && max > min) {
        normalized = Math.log(safeVal / min) / Math.log(max / min);
      } else if (curve !== 1 && !bipolar && max > min) {
        const lin = Math.max(0, (safeVal - min) / (max - min));
        normalized = Math.pow(lin, 1 / curve);
      } else if (max > min) {
        normalized = (safeVal - min) / (max - min);
      }

      return Math.max(0, Math.min(1, normalized)) * 100;
    },
    [min, max, logarithmic, curve, bipolar]
  );

  // 0..100% track position -> value
  const positionToValue = useCallback(
    (pos) => {
      const normalized = Math.max(0, Math.min(1, pos / 100));
      let raw;

      if (logarithmic && min > 0 && max > min) {
        raw = min * Math.pow(max / min, normalized);
      } else if (curve !== 1 && !bipolar && max > min) {
        raw = min + Math.pow(normalized, curve) * (max - min);
      } else {
        raw = min + normalized * (max - min);
      }

      return quantize(raw);
    },
    [min, max, logarithmic, curve, bipolar, quantize]
  );

  const calculateValue = useCallback(
    (clientPos) => {
      if (!trackRef.current) return value;
      const rect = trackRef.current.getBoundingClientRect();
      if (!rect.width && orientation === 'horizontal') return value;
      if (!rect.height && orientation !== 'horizontal') return value;

      let pos;
      if (orientation === 'horizontal') {
        pos = Math.max(0, Math.min(100, ((clientPos - rect.left) / rect.width) * 100));
      } else {
        pos = Math.max(0, Math.min(100, ((rect.bottom - clientPos) / rect.height) * 100));
      }

      // Bipolar zero position (handles asymmetric bipolar ranges too)
      const zeroPos = bipolar && min < 0 && max > 0 ? valueToPosition(0) : 50;
      if (centerDetent && bipolar && !shiftRef.current && Math.abs(pos - zeroPos) < 3.5) {
        return 0;
      }

      return positionToValue(pos);
    },
    [orientation, positionToValue, value, bipolar, centerDetent, min, max, valueToPosition]
  );

  const handleMouseMove = useCallback(
    (e) => {
      if (disabled) return;
      shiftRef.current = e.shiftKey;
      const clientPos = orientation === 'horizontal' ? e.clientX : e.clientY;
      latestPosRef.current = clientPos;

      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        onChangeRef.current?.(calculateValue(latestPosRef.current));
        rafRef.current = null;
      });
    },
    [disabled, calculateValue, orientation]
  );

  const handleMouseUp = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    onChangeEndRef.current?.();
    window.removeEventListener('mousemove', handleMouseMove);
    window.removeEventListener('mouseup', handleMouseUp);
  }, [handleMouseMove]);

  const handleMouseDown = useCallback(
    (e) => {
      if (disabled) return;
      e.preventDefault();
      if (isTouchEcho()) return;
      shiftRef.current = e.shiftKey;
      const clientPos = orientation === 'horizontal' ? e.clientX : e.clientY;
      onChangeRef.current?.(calculateValue(clientPos));
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    },
    [disabled, calculateValue, handleMouseMove, handleMouseUp, orientation]
  );

  // A finger sets it by drawing along it or by a tap. Until then the page may be meant
  const handlePointerDown = useCallback((e) => {
    if (disabled) return;
    const start = value;
    const place = (event) => (orientation === 'horizontal' ? event.clientX : event.clientY);
    followTouch(e, {
      move: handleMouseMove,
      end: (event) => { handleMouseUp(); onChangeRef.current?.(calculateValue(place(event))); },
      cancel: () => { handleMouseUp(); onChangeRef.current?.(start); },
    });
  }, [disabled, value, orientation, calculateValue, handleMouseMove, handleMouseUp]);
  const forTouch = { onPointerDown: handlePointerDown, 'data-slider-track': orientation };

  const handleDoubleClick = useCallback(() => {
    if (disabled) return;
    const resetValue =
      defaultValue !== undefined ? defaultValue : bipolar ? 0 : quantize((min + max) / 2);
    onChange?.(resetValue);
    onChangeEnd?.();
  }, [disabled, defaultValue, bipolar, min, max, onChange, onChangeEnd, quantize]);

  const handleWheel = useCallback(
    (e) => {
      if (disabled || !wheel || e.ctrlKey || e.metaKey) return;
      const turn = -wheelTurn(e);
      if (!turn) return;
      const currentPos = valueToPosition(value);
      const deltaPct = turn * (e.shiftKey ? 0.5 : 2.5);
      const nextVal = positionToValue(Math.max(0, Math.min(100, currentPos + deltaPct)));
      onChange?.(nextVal);
      onChangeEnd?.();
    },
    [disabled, wheel, value, valueToPosition, positionToValue, onChange, onChangeEnd]
  );

  const formatDisplay = useCallback(
    (val) => {
      if (typeof val !== 'number' || Number.isNaN(val)) return String(val ?? '');
      if (formatter) return formatter(val);
      return `${val.toFixed(precision)}${unit}`;
    },
    [precision, unit, formatter]
  );

  const commitInlineEdit = () => {
    const parsed = parseFloat(editDraft.replace(',', '.'));
    if (Number.isFinite(parsed)) {
      const next = quantize(parsed);
      onChange?.(next);
      onChangeEnd?.();
    }
    setIsEditingValue(false);
  };

  const position = valueToPosition(value);
  const zeroPos = bipolar && min < 0 && max > 0 ? valueToPosition(0) : 50;
  const ghostPosition = ghostValue !== undefined ? valueToPosition(ghostValue) : position;
  const showGhost = showGhostValue && ghostValue !== undefined && ghostValue !== value;

  const ticks = showTicks
    ? tickValues.length > 0
      ? tickValues.map((v) => valueToPosition(v))
      : [0, 25, 50, 75, 100]
    : [];

  // Horizontal slider (stacked label + value header over full-width track — zero clipping!)
  if (orientation === 'horizontal') {
    const containerStyle =
      typeof width === 'number' ? { width: `${width}px`, maxWidth: '100%' } : { width };

    return (
      <div
        className={`flex flex-col gap-1.5 min-w-0 select-none ${className}`}
        style={containerStyle}
      >
        {(label || showValue) && (
          <div className="flex items-center justify-between gap-2 min-w-0">
            {label && (
              <span
                className="text-[10px] font-bold uppercase tracking-wider truncate"
                style={{ color: colors.textMuted }}
              >
                {label}
              </span>
            )}
            {showValue && (
              isEditingValue ? (
                <input
                  type="text"
                  value={editDraft}
                  onChange={(e) => setEditDraft(e.target.value)}
                  onBlur={commitInlineEdit}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitInlineEdit();
                    if (e.key === 'Escape') setIsEditingValue(false);
                  }}
                  autoFocus
                  className="w-16 px-1 py-0 text-[11px] font-mono text-right rounded border outline-none"
                  style={{
                    backgroundColor: 'var(--zenith-bg-primary)',
                    borderColor: sliderColor,
                    color: colors.text,
                  }}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (disabled) return;
                    setEditDraft(Number(value).toFixed(step && step < 1 ? 2 : precision));
                    setIsEditingValue(true);
                  }}
                  className="text-[11px] font-mono font-semibold text-right whitespace-nowrap shrink-0 bg-transparent border-0 p-0 cursor-text"
                  style={{ color: colors.text }}
                  title="Click to type exact value"
                >
                  {formatDisplay(value)}
                </button>
              )
            )}
          </div>
        )}

        <div className="relative py-1.5" onWheel={handleWheel}>
          {showTicks && (
            <div className="absolute top-0 left-0 right-0 h-1.5 pointer-events-none">
              {ticks.map((tick, i) => (
                <div
                  key={i}
                  className="w-px h-1.5"
                  style={{
                    position: 'absolute',
                    left: `${tick}%`,
                    backgroundColor: colors.textMuted,
                    opacity: 0.35,
                  }}
                />
              ))}
            </div>
          )}

          <div
            ref={trackRef}
            className="relative rounded-full w-full"
            style={{
              height: 6,
              backgroundColor: colors.track,
              cursor: disabled ? CURSORS.notAllowed : CURSORS.resizeEW,
              opacity: disabled ? 0.5 : 1,
              touchAction: 'pan-y',
            }}
            {...forTouch}
            onMouseDown={handleMouseDown}
            onDoubleClick={handleDoubleClick}
            title={`${label || ''}: ${formatDisplay(value)}\nDouble-click to reset • Scroll to fine-tune`}
          >
            {bipolar && (
              <div
                className="absolute -top-0.5 -bottom-0.5 w-px pointer-events-none"
                style={{
                  left: `${zeroPos}%`,
                  backgroundColor: colors.textMuted,
                  opacity: 0.65,
                }}
              />
            )}

            {showGhost && (
              <div
                className="absolute left-0 top-0 bottom-0 rounded-full pointer-events-none"
                style={{
                  width: `${ghostPosition}%`,
                  backgroundColor: `${sliderColor}40`,
                  opacity: 0.4,
                }}
              />
            )}

            <div
              className="absolute top-0 bottom-0 rounded-full pointer-events-none"
              style={{
                left: bipolar ? `${Math.min(position, zeroPos)}%` : '0',
                width: bipolar ? `${Math.abs(position - zeroPos)}%` : `${position}%`,
                backgroundColor: sliderColor,
                boxShadow: `0 0 6px ${colors.fillGlow}`,
              }}
            />

            <div
              className="absolute top-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full border-2 pointer-events-none"
              style={{
                left: `calc(${position}% - 7px)`,
                backgroundColor: sliderColor,
                borderColor: colors.border,
                boxShadow: `0 2px 5px rgba(0,0,0,0.45), 0 0 6px ${colors.fillGlow}`,
              }}
            />
          </div>
        </div>
      </div>
    );
  }

  // Vertical slider
  return (
    <div className={`inline-flex flex-col items-center gap-2 select-none ${className}`} onWheel={handleWheel}>
      {label && (
        <div
          className="text-[10px] font-bold uppercase tracking-wider"
          style={{ color: colors.textMuted }}
        >
          {label}
        </div>
      )}

      <div className="relative" style={{ height }}>
        {showTicks && (
          <div className="absolute -left-2 top-0 bottom-0 flex flex-col-reverse justify-between pointer-events-none">
            {ticks.map((tick, i) => (
              <div
                key={i}
                className="h-px w-2"
                style={{
                  position: 'absolute',
                  bottom: `${tick}%`,
                  backgroundColor: colors.textMuted,
                  opacity: 0.3,
                }}
              />
            ))}
          </div>
        )}

        <div
          ref={trackRef}
          className="relative rounded-full"
          style={{
            width: 6,
            height,
            backgroundColor: colors.track,
            cursor: disabled ? CURSORS.notAllowed : CURSORS.resizeNS,
            opacity: disabled ? 0.5 : 1,
            touchAction: 'pan-x',
          }}
          {...forTouch}
          onMouseDown={handleMouseDown}
          onDoubleClick={handleDoubleClick}
          title={`${label || ''}: ${formatDisplay(value)}\nDouble-click to reset`}
        >
          {bipolar && (
            <div
              className="absolute -left-0.5 -right-0.5 h-px pointer-events-none"
              style={{
                bottom: `${zeroPos}%`,
                backgroundColor: colors.textMuted,
                opacity: 0.65,
              }}
            />
          )}

          {showGhost && (
            <div
              className="absolute left-0 right-0 bottom-0 rounded-full pointer-events-none"
              style={{
                height: `${ghostPosition}%`,
                backgroundColor: `${sliderColor}40`,
                opacity: 0.4,
              }}
            />
          )}

          <div
            className="absolute left-0 right-0 rounded-full pointer-events-none"
            style={{
              bottom: bipolar ? `${Math.min(position, zeroPos)}%` : '0',
              height: bipolar ? `${Math.abs(position - zeroPos)}%` : `${position}%`,
              backgroundColor: sliderColor,
              boxShadow: `0 0 6px ${colors.fillGlow}`,
            }}
          />

          <div
            className="absolute left-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full border-2 pointer-events-none"
            style={{
              bottom: `calc(${position}% - 7px)`,
              backgroundColor: sliderColor,
              borderColor: colors.border,
              boxShadow: `0 2px 5px rgba(0,0,0,0.45), 0 0 6px ${colors.fillGlow}`,
            }}
          />
        </div>
      </div>

      {showValue && (
        <div className="text-[11px] font-mono font-semibold" style={{ color: colors.text }}>
          {formatDisplay(value)}
        </div>
      )}
    </div>
  );
};

export const LinearSlider = Slider;
