/**
 * INTERACTIVE LFO WAVEFORM CANVAS
 *
 * Graphical X/Y modulation preview & direct input:
 * - Visualizes shape (Sine / Triangle / Square), Delay dead-zone, Attack fade-in, Amount (-100..+100%), Speed (0.1..20Hz)
 * - Drag X = Speed (logarithmic Hz), Drag Y = Amount (bipolar %)
 * - Double-click = reset Speed (2 Hz) & Amount (50%)
 */

import React, { useRef, useEffect, useState, useCallback } from 'react';
import { CURSORS } from '@/lib/ui/cursorSystem';

const MIN_SPEED = 0.1;
const MAX_SPEED = 20;

const speedToNorm = (s) =>
  Math.log(Math.max(MIN_SPEED, Math.min(MAX_SPEED, s)) / MIN_SPEED) /
  Math.log(MAX_SPEED / MIN_SPEED);

const normToSpeed = (n) =>
  Number((MIN_SPEED * Math.pow(MAX_SPEED / MIN_SPEED, Math.max(0, Math.min(1, n)))).toFixed(2));

function evalWave(shape, phase) {
  const p = ((phase % 1) + 1) % 1;
  if (shape === 'square') return p < 0.5 ? 1 : -1;
  if (shape === 'sawtooth') return 1 - p * 2;
  if (shape === 'triangle') {
    if (p < 0.25) return p * 4;
    if (p < 0.75) return 2 - p * 4;
    return p * 4 - 4;
  }
  return Math.sin(p * Math.PI * 2);
}

export const LFOCanvas = ({
  shape = 'sine',
  delay = 0,
  attack = 0,
  amount = 50,
  speed = 2,
  height = 92,
  onChange,
}) => {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const [width, setWidth] = useState(400);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (!containerRef.current) return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 40) setWidth(Math.floor(entry.contentRect.width));
      }
    });
    obs.observe(containerRef.current);
    return () => obs.disconnect();
  }, []);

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
    const accent = cs.getPropertyValue('--zenith-accent-warm').trim() || '#FFB74D';
    const cool = cs.getPropertyValue('--zenith-accent-cool').trim() || '#4ECDC4';
    const bg = cs.getPropertyValue('--zenith-bg-primary').trim() || '#11141b';
    const textMuted = cs.getPropertyValue('--zenith-text-tertiary').trim() || '#888';
    const textPrimary = cs.getPropertyValue('--zenith-text-primary').trim() || '#fff';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const padX = 10;
    const padTop = 20;
    const padBottom = 10;
    const plotW = Math.max(60, width - padX * 2);
    const plotH = Math.max(30, height - padTop - padBottom);
    const midY = padTop + plotH / 2;
    const maxAmp = plotH * 0.44;

    // Center 0 line
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(padX, midY);
    ctx.lineTo(width - padX, midY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Window duration = 2 seconds
    const windowSec = 2.0;
    const delaySec = Math.max(0, delay / 1000);
    const attackSec = Math.max(0, attack / 1000);
    const amtNorm = Math.max(-1, Math.min(1, amount / 100));

    // Draw Delay shaded zone
    if (delaySec > 0) {
      const delayW = Math.min(plotW, (delaySec / windowSec) * plotW);
      ctx.fillStyle = 'rgba(255,255,255,0.04)';
      ctx.fillRect(padX, padTop, delayW, plotH);
    }

    // Draw LFO waveform
    const samples = Math.max(160, plotW);
    const strokeCol = amtNorm >= 0 ? accent : cool;

    ctx.beginPath();
    for (let i = 0; i <= samples; i++) {
      const u = i / samples;
      const tSec = u * windowSec;
      let env = 1;
      if (tSec < delaySec) {
        env = 0;
      } else if (attackSec > 0 && tSec < delaySec + attackSec) {
        env = (tSec - delaySec) / attackSec;
      }
      const phase = Math.max(0, tSec - delaySec) * speed;
      const val = evalWave(shape, phase) * env * amtNorm;
      const x = padX + u * plotW;
      const y = midY - val * maxAmp;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }

    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Header telemetry
    ctx.fillStyle = textMuted;
    ctx.font = '700 10px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`LFO • ${shape.toUpperCase()}`, padX, 13);

    ctx.fillStyle = textPrimary;
    ctx.textAlign = 'right';
    ctx.fillText(
      `${speed.toFixed(1)} Hz  •  ${amount > 0 ? '+' : ''}${Math.round(amount)}%`,
      width - padX,
      13
    );
  }, [width, height, shape, delay, attack, amount, speed]);

  const updateFromPointer = useCallback(
    (clientX, clientY) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const normX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const normY = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
      const nextSpeed = normToSpeed(normX);
      const nextAmount = Math.round((1 - normY * 2) * 100);
      onChange?.({ speed: nextSpeed, amount: Math.max(-100, Math.min(100, nextAmount)) });
    },
    [onChange]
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
        onDoubleClick={() => onChange?.({ speed: 2, amount: 50 })}
        style={{
          display: 'block',
          width: '100%',
          cursor: isDragging ? CURSORS.grabbing : CURSORS.crosshair,
        }}
        title="Drag X: Speed (Hz) • Drag Y: Amount (%) • Double-click: Reset"
      />
    </div>
  );
};
