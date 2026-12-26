/** An automation clip: the curve of one control, with the points and handles it is shaped by. */

import { hair, scaleOf } from '@/lib/rendering/crisp';
import { globalStyleCache } from '@/lib/rendering/StyleCache';
import { eased } from '@/lib/automation/songAutomation';
import { curveView, handleOf, hasHandle } from '@/lib/automation/curveGestures';
import { clipColors, drawClipFrame } from './clipFrame';

const BEND_STEPS = 24;

/** The curve as a path, from one edge of the clip to the other. */
function trace(ctx, points, view, area) {
  const left = area.x - 2;
  const right = area.x + area.width + 2;
  ctx.moveTo(left, view.y(points[0].value));
  points.forEach((from, i) => {
    const [x, y] = [view.x(from.time), view.y(from.value)];
    ctx.lineTo(x, y);
    const to = points[i + 1];
    if (!to) return;
    const end = view.x(to.time);
    if (from.hold) ctx.lineTo(end, y);
    else if (from.bend && end > left && x < right) {
      for (let s = 1; s < BEND_STEPS; s++) {
        const part = s / BEND_STEPS;
        ctx.lineTo(x + (end - x) * part, view.y(from.value + (to.value - from.value) * eased(part, from.bend)));
      }
    }
  });
  ctx.lineTo(right, view.y(points.at(-1).value));
}

/**
 * @param options.active { kind, index } under the pointer or in the hand; points and handles show only then,
 *   and while the clip is selected, so that a row of clips stays calm
 */
export function renderAutomationClip(ctx, clip, box, options) {
  const scale = scaleOf(ctx);
  const colors = clipColors(clip, options.track, 'accent-warm');
  drawClipFrame(ctx, { ...options, clip, kind: 'automation', colors, scale }, box, (area) => {
    const { points } = clip;
    if (!points?.length) return;
    const view = curveView(area, options.pixelsPerBeat, clip.offset || 0);

    ctx.beginPath();
    trace(ctx, points, view, area);
    ctx.lineTo(area.x + area.width + 2, area.y + area.height);
    ctx.lineTo(area.x - 2, area.y + area.height);
    ctx.closePath();
    ctx.fillStyle = colors.content(0.16);
    ctx.fill();

    ctx.beginPath();
    trace(ctx, points, view, area);
    ctx.lineWidth = Math.max(1.5, hair(scale));
    ctx.lineJoin = 'round';
    ctx.strokeStyle = colors.content(0.95);
    ctx.stroke();

    const { active } = options;
    if (area.height < 22 || !(options.isSelected || options.isHovered || active)) return;
    const ground = globalStyleCache.get('--zenith-bg-primary') || '#171614';
    const visible = (x) => x > area.x - 8 && x < Math.min(area.x + area.width, options.visibleWidth ?? Infinity) + 8;
    points.forEach((p, i) => {
      if (hasHandle(points, i, view)) {
        const at = handleOf(points, i, view);
        if (visible(at.x)) {
          const on = active?.kind === 'bend' && active.index === i;
          ctx.beginPath();
          ctx.arc(at.x, at.y, on ? 4.5 : 3, 0, Math.PI * 2);
          ctx.fillStyle = on ? colors.content(1) : ground;
          ctx.fill();
          ctx.lineWidth = 1.25;
          ctx.strokeStyle = colors.content(0.9);
          ctx.stroke();
        }
      }
      const x = view.x(p.time);
      if (!visible(x)) return;
      const on = active?.kind === 'point' && active.index === i;
      ctx.beginPath();
      ctx.arc(x, view.y(p.value), on ? 5.5 : 3.75, 0, Math.PI * 2);
      ctx.fillStyle = colors.content(1);
      ctx.fill();
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = ground;
      ctx.stroke();
    });
  });
}
