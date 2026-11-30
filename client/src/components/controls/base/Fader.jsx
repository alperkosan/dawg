/**
 * CONSOLE FADER CONTROL v2.0 — Machined Studio Hardware Fader
 *
 * Features:
 * - Precision machined fader cap with center hairline (no glowing pill stick)
 * - Zero-lag drag (no CSS transition during drag), Shift+Drag 5x fine control
 * - Unity (0 dB) reference tick + subtle scale marks
 * - Mouse wheel fine nudge & Double-click to reset to default (0.0 dB)
 * - Portaled live dB HUD while dragging when showValue={false}
 */

import React, { useState, useRef, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useControlTheme } from '../useControlTheme';
import { setGlobalCursor, clearGlobalCursor } from '@/lib/ui/cursorSystem';

export const Fader = ({
  label,
  value = 0,
  min = -60,
  max = 12,
  defaultValue = 0,
  onChange,
  onChangeEnd,
  height = 148,
  width = 34,
  variant = 'default',
  disabled = false,
  showValue = true,
  unit = 'dB',
  precision = 1,
  className = '',
}) => {
  const { colors } = useControlTheme(variant);
  const [isDragging, setIsDragging] = useState(false);
  const [hudPos, setHudPos] = useState(null);

  const trackRef = useRef(null);
  const rafRef = useRef(null);
  const dragStateRef = useRef({ startY: 0, startValue: 0 });
  const latestEventRef = useRef({ clientY: 0, shiftKey: false });
  const onChangeRef = useRef(onChange);
  const onChangeEndRef = useRef(onChangeEnd);

  useEffect(() => {
    onChangeRef.current = onChange;
    onChangeEndRef.current = onChangeEnd;
  }, [onChange, onChangeEnd]);

  const valueToPosition = useCallback((val) => {
    const safeVal = typeof val === 'number' && !Number.isNaN(val) ? val : defaultValue;
    const clamped = Math.max(min, Math.min(max, safeVal));
    const span = max - min;
    if (span === 0) return 0;
    return ((clamped - min) / span) * 100;
  }, [min, max, defaultValue]);

  const calculateAbsoluteValue = useCallback((clientY) => {
    if (!trackRef.current) return min;
    const rect = trackRef.current.getBoundingClientRect();
    const pctFromTop = Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100));
    const pct = 100 - pctFromTop;
    return min + (pct / 100) * (max - min);
  }, [min, max]);

  const formatReadout = useCallback((val) => {
    if (typeof val !== 'number' || Number.isNaN(val)) return '0.0';
    if (val <= min + 0.25 && min <= -50) return `-∞ ${unit}`.trim();
    return `${val > 0 ? '+' : ''}${val.toFixed(precision)}${unit ? ` ${unit}` : ''}`;
  }, [min, precision, unit]);

  const handleMouseMove = useCallback((e) => {
    if (disabled) return;
    latestEventRef.current = { clientY: e.clientY, shiftKey: e.shiftKey };

    if (rafRef.current !== null) return;

    rafRef.current = requestAnimationFrame(() => {
      const { clientY, shiftKey } = latestEventRef.current;
      let nextVal;
      if (shiftKey && trackRef.current) {
        // 5x fine relative control when Shift is held
        const rect = trackRef.current.getBoundingClientRect();
        const deltaY = dragStateRef.current.startY - clientY;
        const deltaPct = (deltaY / Math.max(1, rect.height)) * 0.2;
        nextVal = dragStateRef.current.startValue + deltaPct * (max - min);
      } else {
        nextVal = calculateAbsoluteValue(clientY);
        // Subtle magnetic snap near 0 dB unity (+/- 0.35 dB)
        if (min < 0 && max > 0 && Math.abs(nextVal) < 0.35) {
          nextVal = 0;
        }
      }

      const clamped = Math.max(min, Math.min(max, nextVal));
      onChangeRef.current?.(clamped);

      if (trackRef.current) {
        const rect = trackRef.current.getBoundingClientRect();
        const posPct = ((clamped - min) / (max - min)) * 100;
        const capY = rect.bottom - (posPct / 100) * rect.height;
        setHudPos({ x: rect.left + rect.width / 2, y: capY - 18 });
      }
      rafRef.current = null;
    });
  }, [disabled, min, max, calculateAbsoluteValue]);

  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
    setHudPos(null);
    clearGlobalCursor();

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    onChangeEndRef.current?.();
    window.removeEventListener('mousemove', handleMouseMove);
    window.removeEventListener('mouseup', handleMouseUp);
  }, [handleMouseMove]);

  const handleMouseDown = useCallback((e) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const clickedVal = e.shiftKey ? value : calculateAbsoluteValue(e.clientY);
    const snappedVal = (!e.shiftKey && min < 0 && max > 0 && Math.abs(clickedVal) < 0.35) ? 0 : clickedVal;

    dragStateRef.current = { startY: e.clientY, startValue: snappedVal };
    latestEventRef.current = { clientY: e.clientY, shiftKey: e.shiftKey };

    if (!e.shiftKey) {
      onChangeRef.current?.(snappedVal);
    }

    if (!showValue && trackRef.current) {
      const rect = trackRef.current.getBoundingClientRect();
      const posPct = ((snappedVal - min) / (max - min)) * 100;
      const capY = rect.bottom - (posPct / 100) * rect.height;
      setHudPos({ x: rect.left + rect.width / 2, y: capY - 18 });
    }

    setIsDragging(true);
    setGlobalCursor('resizeNS');
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  }, [disabled, value, min, max, showValue, calculateAbsoluteValue, handleMouseMove, handleMouseUp]);

  const handleDoubleClick = useCallback((e) => {
    e.stopPropagation();
    if (disabled) return;
    onChange?.(defaultValue);
    onChangeEnd?.();
  }, [disabled, defaultValue, onChange, onChangeEnd]);

  const handleWheel = useCallback((e) => {
    if (disabled) return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey ? 0.2 : 1.0;
    const dir = e.deltaY < 0 ? 1 : -1;
    const next = Math.max(min, Math.min(max, value + dir * step));
    onChange?.(next);
    onChangeEnd?.();
  }, [disabled, min, max, value, onChange, onChangeEnd]);

  const position = valueToPosition(value);
  const unityPos = (min < 0 && max > 0) ? valueToPosition(0) : null;
  const capHeight = 24;
  const capWidth = Math.min(24, Math.max(18, width - 6));

  return (
    <div
      className={`inline-flex flex-col items-center gap-1.5 select-none ${className}`}
      style={{ height: height === '100%' ? '100%' : undefined }}
      role="slider"
      aria-label={label || 'Fader'}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-disabled={disabled}
      title={`${formatReadout(value)} • Shift+Sürükle: Hassas • Çift Tık: 0 dB`}
    >
      {label && (
        <div
          className="text-[9.5px] font-mono font-bold uppercase tracking-wider"
          style={{ color: colors.textMuted }}
        >
          {label}
        </div>
      )}

      {/* Portaled live dB HUD while dragging */}
      {isDragging && !showValue && hudPos && typeof document !== 'undefined' && createPortal(
        <div
          className="fader-drag-hud pointer-events-none fixed whitespace-nowrap px-2 py-0.5 font-mono text-[10px] font-bold"
          style={{
            left: `${hudPos.x}px`,
            top: `${hudPos.y}px`,
            transform: 'translate(-50%, -100%)',
            zIndex: 10060,
            backgroundColor: 'var(--zenith-bg-primary)',
            color: 'var(--zenith-text-primary)',
            border: '1px solid var(--zenith-accent-hot)',
            borderRadius: 'var(--zenith-radius-sm, 6px)',
            boxShadow: 'var(--zenith-shadow-lg)',
          }}
        >
          {formatReadout(value)}
        </div>,
        document.body
      )}

      {/* Machined Console Fader Slot */}
      <div
        ref={trackRef}
        className={`relative flex items-center justify-center ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-ns-resize'}`}
        style={{ width, height, flex: height === '100%' ? '1 1 auto' : undefined }}
        onMouseDown={handleMouseDown}
        onDoubleClick={handleDoubleClick}
        onWheel={handleWheel}
      >
        {/* Subtle Unity 0 dB reference notch */}
        {unityPos !== null && (
          <div
            className="pointer-events-none absolute left-0 right-0 flex items-center justify-between"
            style={{ bottom: `${unityPos}%` }}
          >
            <span style={{ width: '4px', height: '1px', background: 'rgba(242, 239, 234, 0.22)' }} />
            <span style={{ width: '4px', height: '1px', background: 'rgba(242, 239, 234, 0.22)' }} />
          </div>
        )}

        {/* Recessed 3px Matte Rail */}
        <div
          className="relative rounded-full overflow-hidden"
          style={{
            width: '3px',
            height: '100%',
            backgroundColor: 'rgba(255, 255, 255, 0.06)',
          }}
        >
          {/* Calm smoked level fill — only illuminates crimson while actively dragging */}
          <div
            className="absolute bottom-0 left-0 right-0"
            style={{
              height: `${position}%`,
              backgroundColor: isDragging
                ? 'var(--zenith-accent-hot)'
                : value > 0.1
                  ? 'rgba(217, 155, 67, 0.55)'
                  : 'rgba(242, 239, 234, 0.22)',
              transition: isDragging ? 'none' : 'height 60ms ease-out, background-color 140ms ease',
            }}
          />
        </div>

        {/* Machined Matte Console Fader Cap */}
        <div
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 flex flex-col items-center justify-center"
          style={{
            bottom: `calc(${position}% - ${capHeight / 2}px)`,
            width: `${capWidth}px`,
            height: `${capHeight}px`,
            borderRadius: '4px',
            background: 'linear-gradient(180deg, #22232B 0%, #15161C 50%, #1C1D24 100%)',
            border: `1px solid ${isDragging ? 'var(--zenith-accent-hot)' : 'rgba(242, 239, 234, 0.13)'}`,
            boxShadow: isDragging
              ? '0 4px 12px rgba(0, 0, 0, 0.7)'
              : '0 2px 6px rgba(0, 0, 0, 0.5)',
            transition: isDragging ? 'none' : 'bottom 60ms ease-out, border-color 120ms ease',
          }}
        >
          {/* Subtle top groove */}
          <span style={{ width: '54%', height: '1px', background: 'rgba(255, 255, 255, 0.07)', marginBottom: '3px' }} />
          {/* Soft center indicator line */}
          <span
            style={{
              width: '72%',
              height: '1.5px',
              borderRadius: '1px',
              backgroundColor: isDragging ? 'var(--zenith-accent-hot)' : 'rgba(242, 239, 234, 0.68)',
            }}
          />
          {/* Subtle bottom groove */}
          <span style={{ width: '54%', height: '1px', background: 'rgba(0, 0, 0, 0.45)', marginTop: '3px' }} />
        </div>
      </div>

      {showValue && (
        <div
          className="text-[10.5px] font-mono font-semibold"
          style={{ color: colors.text }}
        >
          {formatReadout(value)}
        </div>
      )}
    </div>
  );
};
