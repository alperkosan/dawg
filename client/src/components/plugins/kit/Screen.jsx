import React, { useEffect, useRef, useState } from 'react';
import { useRenderer } from '@/services/CanvasRenderManager';
import { clamp } from './units';

/**
 * The one black display. `draw(ctx, w, h, now)` runs every frame in CSS pixels.
 *
 * handles: draggable points on the display (0..1, origin top-left):
 *   [{ id, x, y, label, text, onDrag({ x, y }, event), onReset(), onWheel(dir, event), axis?: 'x' | 'y', shape?: 'dot' | 'line' }]
 *   shape 'line' with axis 'y' is a full-width horizontal line, with axis 'x' a full-height vertical one.
 * children: DOM overlays such as <Readout>.
 */
export function Screen({ draw, handles = [], label, children, onPointerDown, style }) {
  const box = useRef(null);
  const canvas = useRef(null);
  const size = useRef({ w: 0, h: 0 });

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (!canvas.current) return; // another page took its place
      const { width, height } = entry.contentRect;
      const dpr = window.devicePixelRatio || 1;
      size.current = { w: width, h: height };
      canvas.current.width = Math.round(width * dpr);
      canvas.current.height = Math.round(height * dpr);
    });
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);

  useRenderer((now) => {
    const { w, h } = size.current;
    if (!w || !h || !draw || !canvas.current) return;
    const ctx = canvas.current.getContext('2d');
    const dpr = canvas.current.width / w;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    draw(ctx, w, h, now ?? performance.now());
    ctx.restore();
  }, 5, 16, []);

  return (
    <div className="fp-screen" ref={box} style={style} onPointerDown={onPointerDown}>
      <canvas ref={canvas} role="img" aria-label={label} />
      {handles.map((handle) => <Handle key={handle.id} box={box} {...handle} />)}
      {children}
    </div>
  );
}

function Handle({ box, x, y, label, text, onDrag, onReset, onWheel, axis, shape = 'dot' }) {
  const ref = useRef(null);
  const drag = useRef(null);
  const [active, setActive] = useState(false);
  const wheel = useRef(onWheel);
  wheel.current = onWheel;

  useEffect(() => {
    const el = ref.current;
    const listen = (e) => {
      if (!wheel.current) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.deltaY) wheel.current(e.deltaY < 0 ? 1 : -1, e);
    };
    el.addEventListener('wheel', listen, { passive: false });
    return () => el.removeEventListener('wheel', listen);
  }, []);

  const move = (nx, ny, e) => onDrag?.({ x: axis === 'y' ? x : clamp(nx, 0, 1), y: axis === 'x' ? y : clamp(ny, 0, 1) }, e);
  const line = shape === 'line' ? ` fp-handle--line-${axis}` : '';
  return (
    <button
      ref={ref} type="button" className={`fp-handle${line}`} data-active={active || undefined}
      aria-label={text ? `${label}, ${text}` : label}
      data-flip={(axis === 'x' ? x > 0.75 : y < 0.16) || undefined}
      style={{ left: shape === 'line' && axis === 'y' ? 0 : `${x * 100}%`, top: shape === 'line' && axis === 'x' ? 0 : `${y * 100}%` }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { cx: e.clientX, cy: e.clientY, x, y };
        setActive(true);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const r = box.current.getBoundingClientRect();
        const k = e.shiftKey ? 0.15 : 1;
        d.x += ((e.clientX - d.cx) / r.width) * k;
        d.y += ((e.clientY - d.cy) / r.height) * k;
        d.cx = e.clientX;
        d.cy = e.clientY;
        move(d.x, d.y, e);
      }}
      onPointerUp={() => { drag.current = null; setActive(false); }}
      onPointerCancel={() => { drag.current = null; setActive(false); }}
      onDoubleClick={() => onReset?.()}
      onKeyDown={(e) => {
        const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        const k = e.shiftKey ? 0.002 : 0.01;
        move(x + d[0] * k, y + d[1] * k, e);
      }}
    >
      <span className="fp-handle__tag">{label}{text && <b>{text}</b>}</span>
    </button>
  );
}

/** Big live figure on the screen. Pass `read()` returning text; it updates without re-rendering React. */
export function Readout({ label, read, hot, align = 'right', at = 'top' }) {
  const ref = useRef(null);
  useRenderer(() => {
    if (!ref.current) return;
    const text = read();
    if (ref.current.textContent !== text) ref.current.textContent = text;
  }, 6, 66, []);
  return (
    <div className="fp-readout" data-align={align} data-at={at} data-hot={hot || undefined}>
      <span ref={ref} />{label}
    </div>
  );
}
