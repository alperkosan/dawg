/**
 * CONSOLE FADER CONTROL v2.0 — Machined Studio Hardware Fader
 *
 * Features:
 * - Precision machined fader cap with center hairline (no glowing pill stick)
 * - Zero-lag drag (no CSS transition during drag), Shift+Drag 5x fine control
 * - Grabbing the cap keeps the value; pressing elsewhere on the rail moves it there
 * - More travel around 0 dB (see levelScale.js)
 * - Unity (0 dB) reference tick + subtle scale marks
 * - Mouse wheel fine nudge & Double-click to reset to default (0.0 dB)
 * - Portaled live dB HUD while dragging when showValue={false}
 */

import React, { useState, useRef, useCallback, useEffect } from 'react';
import { wheelTurn } from '@/lib/ui/wheelTurn';
import { createPortal } from 'react-dom';
import { useLocale } from '@/store/useLocaleStore';
import { followTouch, isTouchEcho, sliderKey } from '@/lib/ui/touchDrag';
import { useControlTheme } from '../useControlTheme';
import { setGlobalCursor, clearGlobalCursor } from '@/lib/ui/cursorSystem';
import { dbToPosition, positionToDb } from '@/lib/utils/levelScale';

const CAP_HEIGHT = 24;
const FINE_DRAG = 0.2;
/** Dragging within this many dB of 0 lands on 0. */
const UNITY_SNAP = 0.35;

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
  'aria-label': ariaLabel = label || 'Fader',
}) => {
  const { colors } = useControlTheme(variant);
  const { t } = useLocale();
  const [isDragging, setIsDragging] = useState(false);
  const [hudPos, setHudPos] = useState(null);

  const trackRef = useRef(null);
  const rafRef = useRef(null);
  // Travel so far (0..1, may run past the ends) and the pointer height it belongs to
  const dragStateRef = useRef({ y: 0, position: 0 });
  const latestEventRef = useRef({ clientY: 0, shiftKey: false });
  const onChangeRef = useRef(onChange);
  const onChangeEndRef = useRef(onChangeEnd);

  useEffect(() => {
    onChangeRef.current = onChange;
    onChangeEndRef.current = onChangeEnd;
  }, [onChange, onChangeEnd]);

  const valueToPosition = useCallback((val) => (
    dbToPosition(typeof val === 'number' && !Number.isNaN(val) ? val : defaultValue, min, max)
  ), [min, max, defaultValue]);

  const valueAt = useCallback((position) => {
    const val = positionToDb(position, min, max);
    return min < 0 && max > 0 && Math.abs(val) < UNITY_SNAP ? 0 : val;
  }, [min, max]);

  const placeHud = useCallback((val) => {
    const rect = trackRef.current.getBoundingClientRect();
    setHudPos({ x: rect.left + rect.width / 2, y: rect.bottom - valueToPosition(val) * rect.height - 18 });
  }, [valueToPosition]);

  const formatReadout = useCallback((val) => {
    if (typeof val !== 'number' || Number.isNaN(val)) return '0.0';
    if (val <= min + 0.25 && min <= -50) return `-∞ ${unit}`.trim();
    return `${val > 0 ? '+' : ''}${val.toFixed(precision)}${unit ? ` ${unit}` : ''}`;
  }, [min, precision, unit]);

  const applyDrag = useCallback(() => {
    rafRef.current = null;
    if (!trackRef.current) return;
    const { clientY, shiftKey } = latestEventRef.current;
    const drag = dragStateRef.current;
    const travel = (drag.y - clientY) / Math.max(1, trackRef.current.getBoundingClientRect().height);
    if (travel === 0) return;
    drag.position += travel * (shiftKey ? FINE_DRAG : 1);
    drag.y = clientY;
    // Fine dragging must be able to stop just beside 0 dB
    const next = shiftKey ? positionToDb(drag.position, min, max) : valueAt(drag.position);
    onChangeRef.current?.(next);
    placeHud(next);
  }, [min, max, valueAt, placeHud]);

  const handleMouseMove = useCallback((e) => {
    if (disabled) return;
    latestEventRef.current = { clientY: e.clientY, shiftKey: e.shiftKey };
    if (rafRef.current === null) rafRef.current = requestAnimationFrame(applyDrag);
  }, [disabled, applyDrag]);

  const handleMouseUp = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      applyDrag();
    }

    setIsDragging(false);
    setHudPos(null);
    clearGlobalCursor();

    onChangeEndRef.current?.();
    window.removeEventListener('mousemove', handleMouseMove);
    window.removeEventListener('mouseup', handleMouseUp);
  }, [applyDrag, handleMouseMove]);

  const handleMouseDown = useCallback((e) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (isTouchEcho()) return;

    const rect = trackRef.current.getBoundingClientRect();
    let position = valueToPosition(value);
    let next = value;
    const onCap = Math.abs(rect.bottom - position * rect.height - e.clientY) <= CAP_HEIGHT / 2;
    if (!onCap && !e.shiftKey) {
      position = (rect.bottom - e.clientY) / Math.max(1, rect.height);
      next = valueAt(position);
      onChangeRef.current?.(next);
    }

    dragStateRef.current = { y: e.clientY, position };
    latestEventRef.current = { clientY: e.clientY, shiftKey: e.shiftKey };
    if (!showValue) placeHud(next);

    setIsDragging(true);
    setGlobalCursor('resizeNS');
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  }, [disabled, value, showValue, valueToPosition, valueAt, placeHud, handleMouseMove, handleMouseUp]);

  // A finger takes the cap from wherever it is put down: thrown to that place, a level would jump at every swipe over the mixer
  const handlePointerDown = useCallback((e) => {
    if (disabled) return;
    const start = value;
    const letGo = (change) => () => { if (change) onChangeRef.current?.(start); handleMouseUp(); };
    if (!followTouch(e, { move: handleMouseMove, end: letGo(false), cancel: (event) => { if (rafRef.current !== null) { cancelAnimationFrame(rafRef.current); rafRef.current = null; } letGo(true)(event); } })) return;
    e.stopPropagation();
    dragStateRef.current = { y: e.clientY, position: valueToPosition(value) };
    latestEventRef.current = { clientY: e.clientY, shiftKey: false };
    if (!showValue) placeHud(value);
    setIsDragging(true);
  }, [disabled, value, showValue, valueToPosition, placeHud, handleMouseMove, handleMouseUp]);

  const handleKeyDown = useCallback((e) => {
    const key = !disabled && e.target === e.currentTarget && sliderKey(e);
    if (!key) return;
    e.preventDefault();
    e.stopPropagation();
    onChange?.(key.to ? { min, max }[key.to] : Math.max(min, Math.min(max, value + key.by * (e.shiftKey ? 0.2 : 1))));
    onChangeEnd?.();
  }, [disabled, min, max, value, onChange, onChangeEnd]);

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
    const dir = -wheelTurn(e);
    if (!dir) return;
    const next = Math.max(min, Math.min(max, value + dir * step));
    onChange?.(next);
    onChangeEnd?.();
  }, [disabled, min, max, value, onChange, onChangeEnd]);

  const position = valueToPosition(value) * 100;
  const unityPos = (min < 0 && max > 0) ? valueToPosition(0) * 100 : null;
  const capWidth = Math.min(24, Math.max(18, width - 6));

  return (
    <div
      className={`inline-flex flex-col items-center gap-1.5 select-none ${className}`}
      style={{ height: height === '100%' ? '100%' : undefined }}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      onKeyDown={handleKeyDown}
      aria-orientation="vertical"
      aria-label={ariaLabel}
      aria-valuetext={formatReadout(value)}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-disabled={disabled}
      title={`${formatReadout(value)} • ${t('control.faderHint', { zero: formatReadout(defaultValue) })}`}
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
        style={{ width, height, flex: height === '100%' ? '1 1 auto' : undefined, touchAction: 'pan-x' }}
        onPointerDown={handlePointerDown}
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
            <span style={{ width: '4px', height: '1px', background: 'rgba(var(--zenith-text-primary-rgb, 242, 239, 234), 0.22)' }} />
            <span style={{ width: '4px', height: '1px', background: 'rgba(var(--zenith-text-primary-rgb, 242, 239, 234), 0.22)' }} />
          </div>
        )}

        {/* Recessed 3px Matte Rail */}
        <div
          className="relative rounded-full overflow-hidden"
          style={{
            width: '3px',
            height: '100%',
            backgroundColor: 'rgba(var(--zenith-lift-rgb, 255, 255, 255), 0.06)',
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
                  : 'rgba(var(--zenith-text-primary-rgb, 242, 239, 234), 0.22)',
              transition: isDragging ? 'none' : 'height 60ms ease-out, background-color 140ms ease',
            }}
          />
        </div>

        {/* Machined Matte Console Fader Cap */}
        <div
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 flex flex-col items-center justify-center"
          style={{
            bottom: `calc(${position}% - ${CAP_HEIGHT / 2}px)`,
            width: `${capWidth}px`,
            height: `${CAP_HEIGHT}px`,
            borderRadius: '4px',
            background: 'linear-gradient(180deg, #22232B 0%, #15161C 50%, #1C1D24 100%)',
            border: `1px solid ${isDragging ? 'var(--zenith-accent-hot)' : 'rgba(242, 239, 234, 0.13)'}`,
            boxShadow: isDragging
              ? '0 4px 12px rgb(0 0 0 / calc(0.7 * var(--zenith-shade, 1)))'
              : '0 2px 6px rgb(0 0 0 / calc(0.5 * var(--zenith-shade, 1)))',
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
