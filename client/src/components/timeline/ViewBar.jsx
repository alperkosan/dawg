import React, { useEffect, useRef, useState } from 'react';
import { CURSORS, clearGlobalCursor, setGlobalCursor } from '@/lib/ui/cursorSystem';
import { frameOf, mapStart, pixelsPer, pullRange } from '@/lib/ui/viewRange';
import './ViewBar.css';

/**
 * The scroll bar of a timeline, and its map: the frame is what is on screen. Pull the frame to move, an end of it
 * to zoom (the other end stays where it is), press beside it to go there. Pushed out of the end of the bar the frame gets small and stops; made longer
 * again at its start, it can be pushed further.
 *
 * @param {{from: number, to: number}} range what is seen, in pixels at zoom 1
 * @param {number} total what the whole bar stands for, in the same measure
 * @param {number} [least] the least that can be shown at once (leastShown): there the frame is as small as it gets
 * @param {(range: {from: number, to: number}, edge: 'start'|'end'|null) => ({from: number, to: number}|void)} onRange
 *   may tell how far it can really go
 * @param {boolean} [zooms] false for a bar that only scrolls: the frame has no ends to pull
 * @param {boolean} [inside] the frame stops as a whole at the end of the bar instead of leaving it; `total` is
 *   then all there is to scroll through, or the hand would stop where the wheel goes on
 * @param {(event: WheelEvent) => void} [onWheel] where the wheel over the bar would not reach the timeline
 * @param {(ctx: CanvasRenderingContext2D, width: number, height: number, span: number) => void} [paint] draws the
 *   content in small; a new function draws anew
 */
export function ViewBar({ orientation = 'horizontal', range, total, least = 0, inside = false, onRange, onWheel, paint, title, zooms = true, className = '' }) {
  const across = orientation === 'horizontal';
  const barRef = useRef(null);
  const canvasRef = useRef(null);
  const dragRef = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  // The frame is under the hand at once; the timeline glides after it
  const [asked, setAsked] = useState(null);
  const arrival = useRef(0);
  const shown = asked || range;
  const length = across ? size.width : size.height;

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(barRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => () => {
    clearTimeout(arrival.current);
    if (dragRef.current) clearGlobalCursor();
  }, []);

  useEffect(() => {
    if (!onWheel) return undefined;
    const bar = barRef.current;
    bar.addEventListener('wheel', onWheel, { passive: false });
    return () => bar.removeEventListener('wheel', onWheel);
  }, [onWheel]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !size.width || !size.height) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);
    const ctx = canvas.getContext('2d');
    // On the scale of the frame: what lies under its middle is in the middle of the screen
    ctx.setTransform(dpr, 0, 0, dpr, mapStart(total, size.width, least) * dpr, 0);
    paint(ctx, total * pixelsPer(total, size.width, least), size.height, total);
  }, [paint, size, total, least]);

  const place = (e) => (across ? e.clientX : e.clientY);

  const go = (next, edge) => setAsked(onRange(next, edge) || next);

  const press = (e) => {
    if (e.button !== 0 || !length) return;
    e.preventDefault();
    e.stopPropagation();
    clearTimeout(arrival.current);
    const edge = e.target.dataset.edge || null;
    let start = shown;
    if (e.target === barRef.current) {
      const { left, top } = barRef.current.getBoundingClientRect();
      const { start: a, end: b } = frameOf(shown, total, length, least);
      start = pullRange(shown, null, place(e) - (across ? left : top) - (a + b) / 2, { total, length, least, inside });
      go(start, null);
    }
    barRef.current.setPointerCapture(e.pointerId);
    dragRef.current = { start, edge, bar: { total, length, least, inside }, at: place(e) };
    setGlobalCursor(!edge ? 'grabbing' : across ? 'resizeEW' : 'resizeNS');
  };

  const move = (e) => {
    const drag = dragRef.current;
    if (!drag) return;
    go(pullRange(drag.start, drag.edge, place(e) - drag.at, drag.bar), drag.edge);
  };

  const release = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    clearGlobalCursor();
    arrival.current = setTimeout(() => setAsked(null), 250);
  };

  // Once it has arrived, or the wheel or a key leads it elsewhere, the frame goes with the view
  const gap = useRef(Infinity);
  useEffect(() => {
    if (!asked || dragRef.current) {
      gap.current = Infinity;
      return;
    }
    const left = Math.abs(asked.from - range.from) + Math.abs(asked.to - range.to);
    if (left > gap.current) setAsked(null);
    gap.current = left;
    const near = 1 / pixelsPer(total, Math.max(1, length), least);
    if (Math.abs(asked.from - range.from) < near && Math.abs(asked.to - range.to) < near) setAsked(null);
  }, [asked, range.from, range.to, total, length, least]);

  // The panel under the bar has its own use for the mouse; only a drag that began there may still end here
  const keep = (e) => e.stopPropagation();
  const keepDrag = (e) => { if (dragRef.current) e.stopPropagation(); };

  const { start, end } = frameOf(shown, total, length, least);
  const cursor = across ? CURSORS.resizeEW : CURSORS.resizeNS;

  return (
    <div
      ref={barRef}
      className={`view-bar view-bar--${orientation} ${className}`}
      title={title}
      onPointerDown={press}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onMouseDown={keep}
      onDoubleClick={keep}
      onTouchStart={keep}
      onTouchMove={keep}
      onMouseMove={keepDrag}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
    >
      {paint && <canvas ref={canvasRef} className="view-bar__map" />}
      <div
        className="view-bar__frame"
        style={{ cursor: CURSORS.grab, ...(across ? { left: start, width: end - start } : { top: start, height: end - start }) }}
      >
        {zooms && <span className="view-bar__end view-bar__end--start" data-edge="start" style={{ cursor }} />}
        {zooms && <span className="view-bar__end view-bar__end--end" data-edge="end" style={{ cursor }} />}
      </div>
    </div>
  );
}
