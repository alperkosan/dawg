import { useEffect, useRef } from 'react';
import { ink, onLight } from '@/lib/rendering/themeInk';
import { noteBox } from '../utils/noteShape';

const KEYBOARD_WIDTH = 80, RULER_HEIGHT = 30;

function drawVoice(ctx, points, dimensions, color) {
  ctx.beginPath();
  let drawing = false;
  for (const { step, pitch } of points) {
    if (Number.isNaN(pitch)) { drawing = false; continue; }
    const x = step * dimensions.stepWidth, y = (127.5 - pitch) * dimensions.keyHeight;
    if (drawing) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    drawing = true;
  }
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.strokeStyle = onLight() ? 'rgba(255,255,255,0.75)' : 'rgba(0,0,0,0.55)'; ctx.lineWidth = 5; ctx.stroke();
  ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
}

/**
 * Over the grid: the line of the voice, and the draft it became. Nothing here is in the pattern yet; a click on a
 * note takes it out of the draft or back in.
 */
export function HumLayer({ hum, viewport, dimensions, color, onPlace }) {
  const canvas = useRef(null), view = useRef(null);
  view.current = { hum, viewport, dimensions, color: color || '#8fb4ff', onPlace };
  const { phase } = hum, moving = phase === 'singing' || Boolean(hum.playing);

  const draw = useRef(() => {
    const node = canvas.current, { hum: h, viewport: v, dimensions: d, color: c, onPlace: show } = view.current;
    if (!node || !d?.stepWidth) return;
    const ratio = window.devicePixelRatio || 1, { clientWidth: w, clientHeight: height } = node;
    if (node.width !== Math.round(w * ratio) || node.height !== Math.round(height * ratio)) { node.width = Math.round(w * ratio); node.height = Math.round(height * ratio); }
    const ctx = node.getContext('2d'), place = h.place();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, height);
    ctx.save();
    ctx.beginPath(); ctx.rect(KEYBOARD_WIDTH, RULER_HEIGHT, w - KEYBOARD_WIDTH, height - RULER_HEIGHT); ctx.clip();
    ctx.translate(KEYBOARD_WIDTH - v.scrollX, RULER_HEIGHT - v.scrollY);
    for (const note of h.notes) {
      const { x, y, width, height: tall } = noteBox(note, d, ratio);
      ctx.globalAlpha = note.out ? 0.25 : 1;
      if (!note.out) { ctx.globalAlpha = 0.38; ctx.fillStyle = c; ctx.fillRect(x, y, width, tall); ctx.globalAlpha = 1; }
      ctx.setLineDash(note.out ? [2, 3] : [4, 3]);
      ctx.lineWidth = note.odd && !note.out ? 2 : 1.25;
      ctx.strokeStyle = note.odd ? getComputedStyle(node).getPropertyValue('--zenith-warning').trim() || '#f0b429' : ink(0.9);
      ctx.strokeRect(x + 0.75, y + 0.75, Math.max(1, width - 1.5), Math.max(1, tall - 1.5));
    }
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    if (h.voice) {
      const { track, from, bpm, startStep } = h.voice, step = 15 / bpm;
      const points = Array.from(track.pitch, (p, i) => ({ step: startStep + (from + i * track.step + 0.016) / step, pitch: p + 12 * h.wish.octave }));
      drawVoice(ctx, points, d, ink(0.75));
    } else if (h.phase === 'singing') {
      const { bpm, startStep } = h.timing;
      drawVoice(ctx, h.trace().map(({ at, pitch }) => ({ step: startStep + at / (15 / bpm), pitch })), d, c);
    }
    if (place !== null) {
      ctx.fillStyle = ink(0.9);
      ctx.fillRect(Math.round(place * d.stepWidth), v.scrollY, 1.5, height);
      if (h.phase === 'singing') show?.(place, h.trace().findLast?.(({ pitch }) => !Number.isNaN(pitch))?.pitch ?? null);
    }
    ctx.restore();
  }).current;

  useEffect(() => { draw(); });
  useEffect(() => {
    if (!moving) return undefined;
    let frame = requestAnimationFrame(function next() { draw(); frame = requestAnimationFrame(next); });
    return () => cancelAnimationFrame(frame);
  }, [moving, draw]);

  const noteAt = (e) => {
    const box = canvas.current.getBoundingClientRect(), x = e.clientX - box.left - KEYBOARD_WIDTH, y = e.clientY - box.top - RULER_HEIGHT;
    if (x < 0 || y < 0) return null;
    return hum.notes.findLast((note) => {
      const at = noteBox(note, dimensions);
      return x + viewport.scrollX >= at.x - 2 && x + viewport.scrollX <= at.x + at.width + 2 && y + viewport.scrollY >= at.y && y + viewport.scrollY <= at.y + at.height;
    }) ?? null;
  };

  return (
    <canvas
      ref={canvas}
      className="prv7-hum-layer"
      data-draft={phase === 'draft' || undefined}
      onMouseDown={(e) => {
        if (phase !== 'draft' || e.button !== 0) return;
        const box = canvas.current.getBoundingClientRect();
        if (e.clientX - box.left < KEYBOARD_WIDTH || e.clientY - box.top < RULER_HEIGHT) return; // the keys and the ruler stay what they are
        e.stopPropagation();
        const note = noteAt(e);
        if (note) hum.toggle(note.id);
      }}
      onMouseMove={(e) => { canvas.current.style.cursor = phase === 'draft' && noteAt(e) ? 'pointer' : 'default'; }}
    />
  );
}
