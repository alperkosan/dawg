/**
 * Fades of an audio clip, drawn as they play: straight lines, each at most half the clip long.
 * The drawing, the handles and the place to grab them all ask here, so they cannot drift apart.
 */

import { hair, scaleOf, snap } from '@/lib/rendering/crisp';
import { ink, shade } from '@/lib/rendering/themeInk';

/** The name bar on top of a clip; fades begin under it */
export const CLIP_HEADER = 18;
const CORNER = 8;

export const longestFade = (clip) => clip.duration / 2;

/** Widths in pixels */
export function fadeWidths(clip, pixelsPerBeat) {
  const width = (beats) => Math.max(0, Math.min(beats || 0, longestFade(clip))) * pixelsPerBeat;
  return { fadeIn: width(clip.fadeIn), fadeOut: width(clip.fadeOut) };
}

/** Where the handles sit in a clip from `x` to `x + width`: at the top of each line, or waiting in the corner */
export function fadeHandles(clip, { x, y, width }, pixelsPerBeat) {
  const { fadeIn, fadeOut } = fadeWidths(clip, pixelsPerBeat);
  return { y: y + CLIP_HEADER, fadeIn: x + Math.max(CORNER, fadeIn), fadeOut: x + width - Math.max(CORNER, fadeOut) };
}

/** 'fadeIn', 'fadeOut' or null for a point; the nearer handle wins when both are in reach */
export function fadeHandleAt(clip, box, pixelsPerBeat, pointX, pointY, reach = 10) {
  const at = fadeHandles(clip, box, pixelsPerBeat);
  if (Math.abs(pointY - at.y) > reach) return null;
  const [toIn, toOut] = [Math.abs(pointX - at.fadeIn), Math.abs(pointX - at.fadeOut)];
  if (Math.min(toIn, toOut) > reach) return null;
  return toIn <= toOut ? 'fadeIn' : 'fadeOut';
}

/** What the fade takes away is dimmed, and the line shows how the level moves */
export function drawFades(ctx, { x, y, width, height }, { fadeIn, fadeOut }, { line = ink(0.7), lineWidth = 1.25 } = {}) {
  const slopes = [];
  if (fadeIn > 2) slopes.push([x, x + fadeIn]);
  if (fadeOut > 2) slopes.push([x + width, x + width - fadeOut]);
  for (const [silent, full] of slopes) {
    ctx.fillStyle = shade(0.34);
    ctx.beginPath();
    ctx.moveTo(silent, y);
    ctx.lineTo(full, y);
    ctx.lineTo(silent, y + height);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = line;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    ctx.moveTo(silent, y + height);
    ctx.lineTo(full, y);
    ctx.stroke();
  }
}

/** A round grip; the one in use is larger and shows with a thin line where in the song the fade ends */
export function drawFadeHandle(ctx, x, y, { hot, color, bottom }) {
  if (hot) {
    const scale = scaleOf(ctx);
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.55;
    ctx.fillRect(snap(x, scale), y, hair(scale), bottom - y);
    ctx.globalAlpha = 1;
  }
  ctx.beginPath();
  ctx.arc(x, y, hot ? 5.5 : 4, 0, Math.PI * 2);
  ctx.fillStyle = hot ? color : ink(0.92);
  ctx.fill();
  ctx.strokeStyle = shade(0.85);
  ctx.lineWidth = 1.5;
  ctx.stroke();
}
