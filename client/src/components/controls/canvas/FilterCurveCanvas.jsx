/**
 * INTERACTIVE FILTER FREQUENCY RESPONSE CANVAS
 *
 * Pro audio X/Y graphical filter input (FabFilter / Serum / Ableton style):
 * - True 20Hz – 20kHz logarithmic frequency grid
 * - Real 2nd-order biquad magnitude curve for Lowpass, Highpass, Bandpass, Notch
 * - Visual Filter Envelope sweep indicator
 * - Drag X = Cutoff (Hz log), Drag Y = Resonance (Q), Wheel = fine Q, Double-click = reset
 */

import React, { useRef, useEffect, useState, useCallback } from 'react';
import { CURSORS } from '@/lib/ui/cursorSystem';

const MIN_FREQ = 20;
const MAX_FREQ = 20000;
const MIN_Q = 0.1;
const MAX_Q = 20;

const FREQ_TICKS = [
  { f: 50, label: '50' },
  { f: 100, label: '100' },
  { f: 200, label: '200' },
  { f: 500, label: '500' },
  { f: 1000, label: '1k' },
  { f: 2000, label: '2k' },
  { f: 5000, label: '5k' },
  { f: 10000, label: '10k' },
];

const freqToNorm = (f) => {
  const clamped = Math.max(MIN_FREQ, Math.min(MAX_FREQ, f));
  return Math.log(clamped / MIN_FREQ) / Math.log(MAX_FREQ / MIN_FREQ);
};

const normToFreq = (n) => {
  const clamped = Math.max(0, Math.min(1, n));
  return MIN_FREQ * Math.pow(MAX_FREQ / MIN_FREQ, clamped);
};

// 2nd/4th-order analog prototype magnitude in dB at frequency f
function computeBiquadDb(f, cutoff, q, type) {
  const w = f / Math.max(20, cutoff);
  const w2 = w * w;
  const safeQ = Math.max(0.5, q + 0.5);
  const denom = Math.sqrt(Math.pow(1 - w2, 2) + Math.pow(w / safeQ, 2));
  const is24 = String(type).endsWith('24');
  const baseType = String(type).replace('24', '');
  let mag = 1;

  if (baseType === 'highpass') {
    mag = w2 / denom;
  } else if (baseType === 'bandpass') {
    mag = (w / safeQ) / denom;
  } else if (baseType === 'notch') {
    mag = Math.abs(1 - w2) / denom;
  } else {
    mag = 1 / denom;
  }

  if (is24) mag = mag * mag;
  return 20 * Math.log10(Math.max(0.001, mag));
}

function formatHz(f) {
  if (f >= 1000) return `${(f / 1000).toFixed(f >= 10000 ? 1 : 2)} kHz`;
  return `${Math.round(f)} Hz`;
}

export const FilterCurveCanvas = ({
  filterType = 'lowpass',
  cutoff = 20000,
  resonance = 0,
  envAmount = 0,
  height = 128,
  onChange,
}) => {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const [width, setWidth] = useState(400);
  const [isDragging, setIsDragging] = useState(false);
  const [isHovering, setIsHovering] = useState(false);

  useEffect(() => {
    if (!containerRef.current) return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 40) {
          setWidth(Math.floor(entry.contentRect.width));
        }
      }
    });
    obs.observe(containerRef.current);
    return () => obs.disconnect();
  }, []);

  const padX = 12;
  const padTop = 22;
  const padBottom = 18;
  const plotW = Math.max(60, width - padX * 2);
  const plotH = Math.max(40, height - padTop - padBottom);

  const dbToY = useCallback(
    (db) => {
      // Display range: +22 dB (top) to -30 dB (bottom)
      const clamped = Math.max(-30, Math.min(22, db));
      const norm = (22 - clamped) / 52;
      return padTop + norm * plotH;
    },
    [plotH]
  );

  const qToY = useCallback(
    (q) => {
      const clamped = Math.max(0, Math.min(MAX_Q, q));
      const norm = Math.sqrt(clamped / MAX_Q);
      return padTop + (1 - norm) * plotH * 0.85 + plotH * 0.05;
    },
    [plotH]
  );

  const yToQ = useCallback(
    (y) => {
      const norm = 1 - (y - padTop - plotH * 0.05) / (plotH * 0.85);
      const clamped = Math.max(0, Math.min(1, norm));
      return Number((clamped * clamped * MAX_Q).toFixed(1));
    },
    [plotH]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cs = getComputedStyle(document.documentElement);
    const accent = cs.getPropertyValue('--zenith-accent-cool').trim() || '#4ECDC4';
    const warm = cs.getPropertyValue('--zenith-accent-warm').trim() || '#FFB74D';
    const bg = cs.getPropertyValue('--zenith-bg-primary').trim() || '#11141b';
    const border = cs.getPropertyValue('--zenith-border-subtle').trim() || 'rgba(255,255,255,0.08)';
    const textMuted = cs.getPropertyValue('--zenith-text-tertiary').trim() || '#888';
    const textPrimary = cs.getPropertyValue('--zenith-text-primary').trim() || '#fff';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    // 0 dB reference line
    const zeroDbY = dbToY(0);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(padX, zeroDbY);
    ctx.lineTo(width - padX, zeroDbY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Log frequency grid
    ctx.font = '600 9px monospace';
    ctx.textAlign = 'center';
    FREQ_TICKS.forEach(({ f, label }) => {
      const x = padX + freqToNorm(f) * plotW;
      ctx.strokeStyle = border;
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, height - padBottom);
      ctx.stroke();

      ctx.fillStyle = textMuted;
      ctx.fillText(label, x, height - 5);
    });

    // Envelope sweep indicator ribbon
    if (Math.abs(envAmount) > 50) {
      const targetFreq = Math.max(MIN_FREQ, Math.min(MAX_FREQ, cutoff + envAmount));
      const x1 = padX + freqToNorm(cutoff) * plotW;
      const x2 = padX + freqToNorm(targetFreq) * plotW;
      ctx.fillStyle = `${warm}22`;
      ctx.fillRect(Math.min(x1, x2), padTop, Math.abs(x2 - x1), plotH);
      ctx.strokeStyle = `${warm}88`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x2, padTop);
      ctx.lineTo(x2, height - padBottom);
      ctx.stroke();
    }

    // Draw frequency response curve
    const steps = Math.max(120, Math.floor(plotW / 2));
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const n = i / steps;
      const f = normToFreq(n);
      const db = computeBiquadDb(f, cutoff, resonance, filterType);
      const x = padX + n * plotW;
      const y = dbToY(db);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }

    // Fill under curve
    ctx.lineTo(padX + plotW, height - padBottom);
    ctx.lineTo(padX, height - padBottom);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, padTop, 0, height - padBottom);
    grad.addColorStop(0, `${accent}44`);
    grad.addColorStop(1, `${accent}04`);
    ctx.fillStyle = grad;
    ctx.fill();

    // Stroke curve
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const n = i / steps;
      const f = normToFreq(n);
      const db = computeBiquadDb(f, cutoff, resonance, filterType);
      const x = padX + n * plotW;
      const y = dbToY(db);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Interactive Cutoff/Q node
    const nodeX = padX + freqToNorm(cutoff) * plotW;
    const nodeY = qToY(resonance);

    ctx.strokeStyle = `${accent}66`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(nodeX, padTop);
    ctx.lineTo(nodeX, height - padBottom);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(nodeX, nodeY, isDragging ? 7 : isHovering ? 6 : 5, 0, Math.PI * 2);
    ctx.fillStyle = isDragging ? textPrimary : accent;
    ctx.fill();
    ctx.strokeStyle = bg;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Header telemetry
    ctx.fillStyle = textMuted;
    ctx.font = '700 10px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(filterType.toUpperCase(), padX, 14);

    ctx.fillStyle = textPrimary;
    ctx.textAlign = 'right';
    ctx.fillText(`${formatHz(cutoff)}  •  ${resonance.toFixed(1)} Q`, width - padX, 14);
  }, [width, height, plotW, plotH, cutoff, resonance, envAmount, filterType, isDragging, isHovering, dbToY, qToY]);

  const updateFromPointer = useCallback(
    (clientX, clientY) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = Math.max(padX, Math.min(rect.width - padX, clientX - rect.left));
      const y = Math.max(padTop, Math.min(rect.height - padBottom, clientY - rect.top));
      const normX = (x - padX) / plotW;
      const nextCutoff = Math.round(normToFreq(normX));
      const nextQ = yToQ(y);
      onChange?.({ cutoff: nextCutoff, resonance: nextQ });
    },
    [plotW, yToQ, onChange]
  );

  useEffect(() => {
    if (!isDragging) return;
    const onMove = (e) => updateFromPointer(e.clientX, e.clientY);
    const onUp = () => setIsDragging(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isDragging, updateFromPointer]);

  const handleWheel = (e) => {
    e.preventDefault();
    const stepQ = e.shiftKey ? 0.2 : 0.8;
    const nextQ = Math.max(0, Math.min(MAX_Q, Number((resonance + (e.deltaY < 0 ? stepQ : -stepQ)).toFixed(1))));
    onChange?.({ resonance: nextQ });
  };

  return (
    <div
      ref={containerRef}
      style={{
        width: '100%',
        borderRadius: 8,
        overflow: 'hidden',
        border: '1px solid var(--zenith-border-subtle)',
        boxShadow: 'inset 0 2px 10px rgba(0,0,0,0.35)',
        marginBottom: 12,
      }}
    >
      <canvas
        ref={canvasRef}
        onMouseDown={(e) => {
          e.preventDefault();
          setIsDragging(true);
          updateFromPointer(e.clientX, e.clientY);
        }}
        onMouseEnter={() => setIsHovering(true)}
        onMouseLeave={() => setIsHovering(false)}
        onDoubleClick={() => onChange?.({ cutoff: 20000, resonance: 0 })}
        onWheel={handleWheel}
        style={{
          display: 'block',
          width: '100%',
          cursor: isDragging ? CURSORS.grabbing : CURSORS.crosshair,
        }}
        title="Drag X: Cutoff (Hz) • Drag Y: Resonance (Q) • Double-click: Reset"
      />
    </div>
  );
};
