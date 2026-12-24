/**
 * Draws one automation lane and lets the hand change it.
 *
 * Select: click for a point and move it at once, drag a point, double or right click removes it.
 * Brush: draw freehand over what is there. Eraser: wipe. Alt ignores the grid, Escape takes a gesture back.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AutomationLane } from '@/features/piano_roll_v7/types/AutomationLane';
import ShortcutManager from '@/lib/core/ShortcutManager';
import { drawStroke, erase, movePoint, putPoint, readout, removePoint } from '@/lib/automation/curveEditing';
import { CURSORS } from '@/lib/ui/cursorSystem';
import './AutomationLaneEditor.css';

const PAD = 9; // room for a point at the very top or bottom
const HIT = 10;
const ERASER = 7;
const TRIPLETS = { '2.67T': 8 / 3, '1.33T': 4 / 3, '0.67T': 2 / 3 };
const FREE = 0.25; // steps between two drawn points without a grid

const gridOf = (snap) => TRIPLETS[snap] || Math.max(0, parseFloat(snap)) || 0;

export function AutomationLaneEditor({ ccNumber, points, setPoints, commit, stepWidth, scrollX, offsetX = 0, snapValue = 1, activeTool = 'select' }) {
  const canvasRef = useRef(null);
  const gesture = useRef(null);
  const createdAt = useRef(0);
  const pointsRef = useRef(points);
  pointsRef.current = points;
  const [hover, setHover] = useState(null); // { index, x, y, value }
  const [selected, setSelected] = useState(-1);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { min, max } = AutomationLane.getValueRange(ccNumber);

  const view = useMemo(() => {
    const inner = Math.max(1, size.height - PAD * 2);
    return {
      x: (time) => offsetX - scrollX + time * stepWidth,
      y: (value) => PAD + (1 - (value - min) / (max - min)) * inner,
      time: (x) => Math.max(0, (x - offsetX + scrollX) / stepWidth),
      value: (y) => Math.round(Math.max(min, Math.min(max, max - ((y - PAD) / inner) * (max - min))))
    };
  }, [size.height, offsetX, scrollX, stepWidth, min, max]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const measure = () => setSize({ width: canvas.clientWidth, height: canvas.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    measure();
    return () => observer.disconnect();
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const { width, height } = size;
    if (!width || !height) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    const styles = getComputedStyle(canvas);
    const color = (name) => styles.getPropertyValue(name).trim();
    ctx.save();
    ctx.beginPath();
    ctx.rect(offsetX, 0, width - offsetX, height);
    ctx.clip();

    ctx.lineWidth = 1;
    ctx.strokeStyle = color('--zenith-border-subtle');
    const beat = 4;
    for (let step = Math.floor(view.time(offsetX) / beat) * beat; view.x(step) < width; step += beat) {
      const x = Math.round(view.x(step)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    // Pan and pitch bend are read from their centre
    if (ccNumber === 10 || ccNumber === 'pitchBend') {
      const y = view.y(ccNumber === 10 ? 64 : 0);
      ctx.strokeStyle = color('--zenith-border-medium');
      ctx.beginPath();
      ctx.moveTo(offsetX, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    if (points.length) {
      const accent = color('--zenith-accent-cool');
      const first = points[0];
      const last = points[points.length - 1];
      ctx.strokeStyle = accent;
      // Before the first and after the last point their values hold
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(offsetX, view.y(first.value));
      ctx.lineTo(view.x(first.time), view.y(first.value));
      ctx.moveTo(view.x(last.time), view.y(last.value));
      ctx.lineTo(Math.max(width, view.x(last.time)), view.y(last.value));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      points.forEach((p) => ctx.lineTo(view.x(p.time), view.y(p.value)));
      ctx.stroke();

      // A freehand line has too many points to show them all
      const dense = points.length > 1 && stepWidth * (last.time - first.time) / (points.length - 1) < 9;
      points.forEach((p, i) => {
        const on = i === selected || i === hover?.index;
        if (dense && !on) return;
        const x = view.x(p.time);
        if (x < offsetX - HIT || x > width + HIT) return;
        ctx.beginPath();
        ctx.arc(x, view.y(p.value), on ? 5.5 : 4, 0, Math.PI * 2);
        ctx.fillStyle = i === selected ? color('--zenith-accent-warm') : accent;
        ctx.fill();
        ctx.strokeStyle = color('--zenith-bg-primary');
        ctx.lineWidth = 1.5;
        ctx.stroke();
      });
    }
    ctx.restore();
  }, [size, points, view, selected, hover?.index, ccNumber, offsetX, stepWidth]);

  useEffect(() => { draw(); }, [draw]);
  useEffect(() => {
    window.addEventListener('themeChanged', draw);
    return () => window.removeEventListener('themeChanged', draw);
  }, [draw]);
  useEffect(() => { setSelected(-1); setHover(null); }, [ccNumber]);

  const pointAt = ({ x, y }) => {
    let best = -1;
    let near = HIT;
    pointsRef.current.forEach((p, i) => {
      const distance = Math.hypot(view.x(p.time) - x, view.y(p.value) - y);
      if (distance <= near) { near = distance; best = i; }
    });
    return best;
  };

  const place = (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const time = view.time(x);
    const grid = e.altKey ? 0 : gridOf(snapValue);
    return { x, y, raw: time, time: grid ? Math.round(time / grid) * grid : time, value: view.value(y), grid };
  };

  const show = (next) => { pointsRef.current = next; setPoints(next); };

  const finish = (keep = true) => {
    const g = gesture.current;
    if (!g) return;
    gesture.current = null;
    if (!keep) show(g.before);
    else if (pointsRef.current !== g.before) commit(g.before, pointsRef.current);
  };

  const remove = (index) => {
    commit(pointsRef.current, removePoint(pointsRef.current, index));
    setSelected(-1);
    setHover(null);
  };

  const onPointerDown = (e) => {
    const at = place(e);
    if (at.x < offsetX || gesture.current) return;
    const index = pointAt(at);
    if (e.button === 2) {
      if (index >= 0) remove(index);
      return;
    }
    if (e.button !== 0) return;
    canvasRef.current.setPointerCapture(e.pointerId);
    const before = pointsRef.current;
    if (activeTool === 'eraser') {
      gesture.current = { kind: 'erase', before, last: at };
      onPointerMove(e);
    } else if (activeTool === 'paintBrush') {
      gesture.current = { kind: 'draw', before, path: [] };
      setSelected(-1);
      onPointerMove(e);
    } else if (index >= 0) {
      gesture.current = { kind: 'move', before, base: before, index, from: at };
      setSelected(index);
    } else {
      const put = putPoint(before, at);
      gesture.current = { kind: 'move', before, base: put.points, index: put.index, from: at };
      createdAt.current = e.timeStamp;
      setSelected(put.index);
      show(put.points);
    }
  };

  const onPointerMove = (e) => {
    const at = place(e);
    const g = gesture.current;
    if (g?.kind === 'move') {
      // A click that trembles is still a click
      if (!g.moved && Math.hypot(at.x - g.from.x, at.y - g.from.y) < 3) return;
      g.moved = true;
      const old = g.base[g.index];
      // Shift keeps to one direction: the one gone further so far
      const dx = Math.abs(at.x - g.from.x);
      const dy = Math.abs(at.y - g.from.y);
      const to = { time: e.shiftKey && dy > dx ? old.time : at.time, value: e.shiftKey && dx >= dy ? old.value : at.value };
      const next = movePoint(g.base, g.index, to);
      setSelected(next.index);
      show(next.points);
    } else if (g?.kind === 'draw') {
      g.path.push({ time: at.raw, value: at.value });
      show(drawStroke(g.before, g.path, at.grid ? Math.min(at.grid, 1) : FREE));
    } else if (g?.kind === 'erase') {
      const reach = ERASER / stepWidth;
      const next = erase(pointsRef.current, Math.min(g.last.raw, at.raw) - reach, Math.max(g.last.raw, at.raw) + reach);
      g.last = at;
      if (next.length !== pointsRef.current.length) show(next);
    }
    const index = g ? -1 : pointAt(at);
    const point = index >= 0 ? pointsRef.current[index] : null;
    setHover(at.x < offsetX && !g ? null : { index, x: at.x, y: at.y, value: point ? point.value : at.value });
  };

  // Delete belongs to the chosen point, not to the notes that are selected above
  const actions = useRef({});
  actions.current = { remove, finish, selected };
  useEffect(() => {
    if (selected < 0) return undefined;
    ShortcutManager.registerContext('AUTOMATION_LANE', 90, {
      onKeyDown: (e) => {
        const { remove: take, finish: end, selected: index } = actions.current;
        if (e.key === 'Escape') {
          if (gesture.current) end(false);
          setSelected(-1);
          return true;
        }
        if ((e.key !== 'Delete' && e.key !== 'Backspace') || gesture.current) return false;
        e.preventDefault();
        take(index);
        return true;
      }
    });
    const elsewhere = (e) => { if (e.target !== canvasRef.current) setSelected(-1); };
    window.addEventListener('pointerdown', elsewhere, true);
    return () => {
      ShortcutManager.unregisterContext('AUTOMATION_LANE');
      window.removeEventListener('pointerdown', elsewhere, true);
    };
  }, [selected]);

  const cursor = activeTool === 'eraser' ? CURSORS.erase
    : activeTool === 'paintBrush' ? CURSORS.draw
      : gesture.current?.kind === 'move' ? CURSORS.grabbing : hover?.index >= 0 ? CURSORS.grab : CURSORS.crosshair;

  return (
    <div className="automation-lane-editor">
      <canvas
        ref={canvasRef}
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => finish()}
        onPointerCancel={() => finish(false)}
        onPointerLeave={() => { if (!gesture.current) setHover(null); }}
        onDoubleClick={(e) => {
          // Not the point that the first of the two clicks has just made
          const index = e.timeStamp - createdAt.current > 700 && activeTool === 'select' ? pointAt(place(e)) : -1;
          if (index >= 0) remove(index);
        }}
        onContextMenu={(e) => e.preventDefault()}
      />
      {hover && (
        <span className="automation-lane-editor__value" style={{ left: Math.min(hover.x + 12, size.width - 64), top: hover.y > 30 ? hover.y - 24 : hover.y + 12 }}>
          {readout(ccNumber, hover.value)}
        </span>
      )}
    </div>
  );
}

export default AutomationLaneEditor;
