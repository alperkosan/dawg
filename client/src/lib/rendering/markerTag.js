/**
 * The tag of a marker on a ruler, the same in the arrangement and the piano roll. It is caught exactly where
 * it is drawn; its line is only drawn, so that the edge of a loop at the same place can be taken.
 */
const FONT = 'bold 10px Inter, system-ui, sans-serif';
const TOP = 2;
const HEIGHT = 16;
const FALLBACK_COLOR = '#8b5cf6';

let measure = null;
const widths = new Map();

export function tagWidth(label) {
  if (!widths.has(label)) {
    measure ||= document.createElement('canvas').getContext('2d');
    if (measure) measure.font = FONT;
    if (widths.size > 500) widths.clear();
    widths.set(label, Math.max(36, (measure?.measureText(label).width || label.length * 6) + 14));
  }
  return widths.get(label);
}

/** The topmost tag at a place on the ruler. @param xOf where a marker stands, in ruler pixels */
export function tagAt(markers, x, y, xOf, unnamed, compact = false) {
  if (y < 0 || y > TOP + HEIGHT + 2) return null;
  return markers.findLast((marker) => {
    const left = xOf(marker);
    return x >= left - 3 && x <= left + (compact ? 8 : tagWidth(marker.label || unnamed)) + 2;
  }) || null;
}

export function drawMarker(ctx, { x, height, label, color = FALLBACK_COLOR, lit = false, compact = false }) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lit ? 2.5 : 1.5;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(x, 0);
  ctx.lineTo(x, height);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = color;
  ctx.globalAlpha = lit ? 1 : 0.88;
  ctx.beginPath();
  ctx.roundRect(x, TOP, compact && !lit ? 8 : tagWidth(label), HEIGHT, [2, 5, 5, 2]);
  ctx.fill();
  if (lit) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
  }

  ctx.globalAlpha = 1;
  ctx.font = FONT;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 2;
  if (lit || !compact) ctx.fillText(label, x + 7, TOP + HEIGHT / 2 + 0.5);
  ctx.restore();
}
