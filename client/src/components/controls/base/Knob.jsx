/**
 * KNOB CONTROL v2.1 - Unified Precision Hardware Rotary Knob
 *
 * Fixes & Upgrades:
 * - Proportional outer arc & inner cap geometry at ALL sizes (including 24px compact knobs)
 * - Active drag no longer strokes a 360° full ring over the value arc
 * - Automatic bipolar arc from 12 o'clock for centered ranges (e.g., Pan -1..+1)
 * - Clean floating monospace HUD readout while dragging compact (showValue=false) knobs
 * - Shift+Drag fine control (5x precision), Double-click reset, RAF throttling
 */

import React, { useState, useRef, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useLocale } from '@/store/useLocaleStore';
import { followTouch, isTouchEcho, sliderKey } from '@/lib/ui/touchDrag';
import { useControlTheme } from '../useControlTheme';
import { setGlobalCursor, clearGlobalCursor } from '@/lib/ui/cursorSystem';

export const Knob = ({
  label,
  value = 0,
  min = 0,
  max = 100,
  defaultValue = 50,
  onChange,
  onChangeEnd,

  // Enhanced props
  ghostValue,
  color,
  sizeVariant = 'medium',
  valueFormatter,
  displayMultiplier = 1,
  showGhostValue = true,
  category,
  step,
  bipolar,

  // Legacy / compact props
  size: legacySize,
  unit = '',
  precision = 0,
  logarithmic = false,
  variant = 'default',
  disabled = false,
  showValue = true,
  className = '',
  'aria-label': ariaLabel = label,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [dragTooltipPos, setDragTooltipPos] = useState(null);
  const dialRef = useRef(null);
  const { colors } = useControlTheme(variant, category);
  const { t } = useLocale();

  const sizeMap = {
    small: 60,
    medium: 80,
    large: 100,
  };
  const knobSize = legacySize || sizeMap[sizeVariant];
  const isCompact = knobSize <= 34;

  // Auto-detect bipolar controls (e.g. Pan: -1..+1) unless explicitly overridden
  const isBipolar = bipolar !== undefined ? bipolar : (min < 0 && max > 0 && Math.abs(min + max) < 0.001);

  const knobColor = color || colors.fill;

  const dragStartRef = useRef({ y: 0, value: 0 });
  const rafRef = useRef(null);
  const applyRef = useRef(null);
  const latestEventRef = useRef({ clientY: 0, shiftKey: false });
  const onChangeRef = useRef(onChange);
  const onChangeEndRef = useRef(onChangeEnd);

  useEffect(() => {
    onChangeRef.current = onChange;
    onChangeEndRef.current = onChangeEnd;
  }, [onChange, onChangeEnd]);

  const valueToNormalized = useCallback((val) => {
    if (typeof val !== 'number' || Number.isNaN(val)) return 0;
    const clamped = Math.max(min, Math.min(max, val));
    if (logarithmic && min > 0) {
      return Math.max(0, Math.min(1, Math.log(clamped / min) / Math.log(max / min)));
    }
    const span = max - min;
    if (span === 0) return 0;
    return Math.max(0, Math.min(1, (clamped - min) / span));
  }, [min, max, logarithmic]);

  const valueToAngle = useCallback((val) => {
    return -135 + valueToNormalized(val) * 270;
  }, [valueToNormalized]);

  const formatValue = useCallback((val) => {
    if (typeof val !== 'number' || Number.isNaN(val)) return val;
    if (valueFormatter) return valueFormatter(val);
    const displayVal = displayMultiplier !== 1 ? val * displayMultiplier : val;
    return `${displayVal.toFixed(precision)}${unit}`;
  }, [precision, unit, valueFormatter, displayMultiplier]);

  const handleMouseMove = useCallback((e) => {
    if (disabled) return;

    latestEventRef.current = { clientY: e.clientY, shiftKey: e.shiftKey };
    if (rafRef.current !== null) return;

    const apply = applyRef.current = () => {
      const deltaY = dragStartRef.current.y - latestEventRef.current.clientY;
      const range = max - min;
      const fineMult = latestEventRef.current.shiftKey ? 0.2 : 1.0;

      let newValue;
      if (logarithmic && min > 0) {
        const factor = Math.pow(1.01, deltaY * fineMult);
        newValue = dragStartRef.current.value * factor;
      } else {
        const sensitivity = latestEventRef.current.shiftKey ? 0.001 : 0.005;
        newValue = dragStartRef.current.value + (deltaY * range * sensitivity);
      }

      let clampedValue = Math.max(min, Math.min(max, newValue));

      if (step && step > 0) {
        clampedValue = Math.round(clampedValue / step) * step;
        clampedValue = Math.max(min, Math.min(max, clampedValue));
      }

      onChangeRef.current?.(clampedValue);
    };
    rafRef.current = requestAnimationFrame(() => { rafRef.current = null; apply(); });
  }, [min, max, logarithmic, disabled, step]);

  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
    setDragTooltipPos(null);
    clearGlobalCursor();

    // The last move may not have been drawn yet
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      applyRef.current?.();
    }

    onChangeEndRef.current?.();

    window.removeEventListener('mousemove', handleMouseMove);
    window.removeEventListener('mouseup', handleMouseUp);
  }, [handleMouseMove]);

  const handleMouseDown = useCallback((e) => {
    if (disabled || typeof value !== 'number' || Number.isNaN(value)) return;
    if (e.button !== 0) return;

    e.preventDefault();
    e.stopPropagation();
    if (isTouchEcho()) return;
    if (!showValue && dialRef.current) {
      const rect = dialRef.current.getBoundingClientRect();
      setDragTooltipPos({ x: rect.left + rect.width / 2, y: rect.top - 8 });
    }
    setIsDragging(true);
    dragStartRef.current = { y: e.clientY, value };
    setGlobalCursor('resizeNS');

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  }, [value, disabled, showValue, handleMouseMove, handleMouseUp]);

  const handlePointerDown = useCallback((e) => {
    if (disabled || typeof value !== 'number' || Number.isNaN(value)) return;
    const start = value;
    if (!followTouch(e, {
      move: handleMouseMove,
      end: handleMouseUp,
      cancel: () => {
        if (rafRef.current !== null) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
        onChangeRef.current?.(start);
        handleMouseUp();
      },
    })) return;
    e.stopPropagation();
    if (!showValue && dialRef.current) {
      const rect = dialRef.current.getBoundingClientRect();
      setDragTooltipPos({ x: rect.left + rect.width / 2, y: rect.top - 8 });
    }
    setIsDragging(true);
    dragStartRef.current = { y: e.clientY, value };
  }, [value, disabled, showValue, handleMouseMove, handleMouseUp]);

  const handleKeyDown = useCallback((e) => {
    const key = !disabled && e.target === e.currentTarget && typeof value === 'number' && sliderKey(e);
    if (!key) return;
    e.preventDefault();
    e.stopPropagation();
    const amount = key.by * (e.shiftKey ? 0.2 : 1);
    const next = key.to ? { min, max }[key.to] : logarithmic && min > 0 ? value * 1.06 ** amount : value + amount * (step || (max - min) / 100);
    onChange?.(Math.max(min, Math.min(max, next)));
    onChangeEnd?.();
  }, [disabled, value, min, max, step, logarithmic, onChange, onChangeEnd]);

  const handleDoubleClick = useCallback((e) => {
    e.stopPropagation();
    if (disabled || typeof value !== 'number' || Number.isNaN(value)) return;
    if (typeof defaultValue !== 'number' || Number.isNaN(defaultValue)) return;

    onChange?.(defaultValue);
    onChangeEnd?.();
  }, [value, defaultValue, disabled, onChange, onChangeEnd]);

  const norm = valueToNormalized(value);
  const angle = -135 + norm * 270;
  const ghostNorm = ghostValue !== undefined ? valueToNormalized(ghostValue) : norm;

  // Strictly separated radii so cap NEVER overlaps value arc at any size
  const center = knobSize / 2;
  const strokeWidth = isCompact ? 2.2 : 3.4;
  const trackRadius = Math.max(4, center - (isCompact ? 2.2 : 4));
  const capRadius = Math.max(3.5, trackRadius - strokeWidth - (isCompact ? 1.1 : 2.6));
  const circumference = 2 * Math.PI * trackRadius;
  const sweepLength = circumference * 0.75; // 270 degrees

  // Compute exact active arc stroke & rotation (unipolar or bipolar from 12 o'clock)
  let valueArcLength = 0;
  let valueArcRotation = 135; // 7 o'clock start for unipolar

  if (isBipolar) {
    const delta = norm - 0.5; // -0.5 .. +0.5
    valueArcLength = Math.abs(delta) * sweepLength;
    // 270 deg in SVG rotate() is 12 o'clock (top)
    valueArcRotation = delta >= 0 ? 270 : 270 - Math.abs(delta) * 270;
  } else {
    valueArcLength = norm * sweepLength;
    valueArcRotation = 135;
  }

  const showGhost = !isBipolar && showGhostValue && ghostValue !== undefined && ghostValue !== value;
  const ghostArcLength = ghostNorm * sweepLength;

  return (
    <div
      className={`relative flex flex-col items-center gap-1 select-none ${className}`}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      onKeyDown={handleKeyDown}
      aria-label={ariaLabel}
      aria-valuetext={String(formatValue(value))}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-disabled={disabled}
      title={`${ariaLabel ? `${ariaLabel}: ` : ''}${formatValue(value)}\n${t('control.knobHint')}`}
    >
      {/* Portaled live readout while dragging compact knobs (never clipped by overflow:hidden) */}
      {isDragging && !showValue && dragTooltipPos && typeof document !== 'undefined' && createPortal(
        <div
          className="pointer-events-none fixed whitespace-nowrap px-2 py-0.5 font-mono text-[10px] font-semibold"
          style={{
            left: `${dragTooltipPos.x}px`,
            top: `${dragTooltipPos.y}px`,
            transform: 'translate(-50%, -100%)',
            zIndex: 10050,
            backgroundColor: 'var(--zenith-bg-primary)',
            color: 'var(--zenith-text-primary)',
            border: '1px solid var(--zenith-accent-hot, var(--zenith-border-strong))',
            borderRadius: 'var(--zenith-radius-sm, 6px)',
            boxShadow: 'var(--zenith-shadow-lg)',
          }}
        >
          {formatValue(value)}
        </div>,
        document.body
      )}

      {/* Label */}
      {label && (
        <div
          className="text-[10px] font-bold uppercase tracking-wider"
          style={{ color: colors.textMuted }}
        >
          {label}
        </div>
      )}

      {/* Hardware Rotary Dial */}
      <div
        ref={dialRef}
        style={{ width: knobSize, height: knobSize, touchAction: 'pan-x' }}
        onPointerDown={handlePointerDown}
        className={`relative flex items-center justify-center ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-ns-resize'}`}
        onMouseDown={handleMouseDown}
        onDoubleClick={handleDoubleClick}
      >
        <svg width={knobSize} height={knobSize} viewBox={`0 0 ${knobSize} ${knobSize}`}>
          <defs>
            <radialGradient id={`knob-cap-${knobSize}`} cx="38%" cy="32%" r="68%">
              <stop offset="0%" stopColor="var(--zenith-bg-tertiary)" />
              <stop offset="60%" stopColor="var(--zenith-bg-secondary)" />
              <stop offset="100%" stopColor="var(--zenith-bg-primary)" />
            </radialGradient>
          </defs>

          {/* Outer Track (270° background arc) */}
          <circle
            cx={center}
            cy={center}
            r={trackRadius}
            stroke="var(--zenith-border-medium)"
            strokeWidth={strokeWidth}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={`${sweepLength} ${circumference}`}
            transform={`rotate(135 ${center} ${center})`}
          />

          {/* Ghost value arc */}
          {showGhost && ghostArcLength > 0.5 && (
            <circle
              cx={center}
              cy={center}
              r={trackRadius}
              stroke={`${knobColor}40`}
              strokeWidth={strokeWidth}
              fill="none"
              strokeDasharray={`${ghostArcLength} ${circumference}`}
              strokeLinecap="round"
              transform={`rotate(135 ${center} ${center})`}
              opacity="0.45"
            />
          )}

          {/* Active Value Arc (strictly proportional to current value) */}
          {valueArcLength > 0.4 && (
            <circle
              cx={center}
              cy={center}
              r={trackRadius}
              stroke={isDragging ? 'var(--zenith-accent-hot, #D9462F)' : knobColor}
              strokeWidth={strokeWidth}
              fill="none"
              strokeDasharray={`${valueArcLength} ${circumference}`}
              strokeLinecap="round"
              transform={`rotate(${valueArcRotation} ${center} ${center})`}
              style={{
                transition: isDragging ? 'none' : 'stroke-dasharray 0.08s ease-out',
              }}
            />
          )}

          {/* Machined Inner Dial Cap (strictly inside trackRadius) */}
          <circle
            cx={center}
            cy={center}
            r={capRadius}
            fill={`url(#knob-cap-${knobSize})`}
            stroke={isDragging ? 'rgba(255, 255, 255, 0.28)' : 'rgba(255, 255, 255, 0.1)'}
            strokeWidth="1"
          />
        </svg>

        {/* Precision Indicator Notch */}
        <div
          className="absolute rounded-full pointer-events-none"
          style={{
            width: isCompact ? '2px' : '2.5px',
            height: Math.max(4, capRadius * 0.65),
            top: center - capRadius + (isCompact ? 1.5 : 2.5),
            backgroundColor: isDragging ? 'var(--zenith-accent-hot, #D9462F)' : knobColor,
            transform: `rotate(${angle}deg)`,
            transformOrigin: `50% ${capRadius - (isCompact ? 1.5 : 2.5)}px`,
            transition: isDragging ? 'none' : 'transform 0.08s ease-out',
          }}
        />
      </div>

      {/* Precision Monospace Readout */}
      {showValue && (
        <div
          className="text-[11px] font-mono font-semibold px-1.5 py-0.5"
          style={{
            color: colors.text,
            backgroundColor: 'var(--zenith-bg-primary)',
            border: '1px solid var(--zenith-border-subtle)',
            borderRadius: 'var(--zenith-radius-sm, 6px)',
          }}
        >
          {formatValue(value)}
        </div>
      )}
    </div>
  );
};
