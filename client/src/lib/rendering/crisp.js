/**
 * Lines and edges on whole device pixels: at 125% or 150% display scale, or mid-scroll, anything between
 * two pixels is smeared over both. Weight is told by opacity, never by a fraction of a pixel.
 */
export const scaleOf = (ctx) => ctx.getTransform?.().a || 1;

export const snap = (value, scale = 1) => Math.round(value * scale) / scale;

/** The thinnest line that is still one or more whole pixels */
export const hair = (scale = 1) => Math.max(1, Math.round(scale)) / scale;

export function verticals(ctx, xs, top, height, color) {
  const scale = scaleOf(ctx);
  const width = hair(scale);
  ctx.fillStyle = color;
  for (const x of xs) ctx.fillRect(snap(x, scale), top, width, height);
}

export function horizontals(ctx, ys, left, width, color) {
  const scale = scaleOf(ctx);
  const height = hair(scale);
  ctx.fillStyle = color;
  for (const y of ys) ctx.fillRect(left, snap(y, scale), width, height);
}
