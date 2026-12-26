/**
 * The ground under the clips. Songs are built in phrases of four bars, so those carry the weight: their lines
 * are the firm ones and every other phrase lies on a lighter ground. Bars and beats step back behind the clips.
 */

import { globalStyleCache } from '@/lib/rendering/StyleCache';
import { horizontals, verticals } from '@/lib/rendering/crisp';
import { ink, shade } from '@/lib/rendering/themeInk';

const BEATS_PER_BAR = 4;
export const BARS_PER_PHRASE = 4;

/** Zoomed out, only every 2nd, 4th, 8th... bar keeps its line or number, so they stay `minPx` apart. */
export function barStepFor(pixelsPerBeat, minPx) {
  let step = 1;
  while (step * BEATS_PER_BAR * pixelsPerBeat < minPx && step < 1024) step *= 2;
  return step;
}

/** Which lines are drawn, by weight, as x positions */
export function gridLines({ width, offsetX, pixelsPerBeat, snapSize }) {
  const lines = { fine: [], beats: [], bars: [], phrases: [] };
  const barEvery = BEATS_PER_BAR * barStepFor(pixelsPerBeat, 20);
  // A phrase line has to stay rarer than the bar lines around it
  const phraseEvery = Math.max(BEATS_PER_BAR * BARS_PER_PHRASE, barEvery * BARS_PER_PHRASE);
  const showBeats = pixelsPerBeat >= 14;
  const fine = snapSize > 0 && snapSize < 1 && pixelsPerBeat * snapSize >= 10 ? snapSize : 0;
  const last = (offsetX + width) / pixelsPerBeat;
  for (let beat = Math.max(0, Math.floor(offsetX / pixelsPerBeat)); beat <= last; beat++) {
    const x = beat * pixelsPerBeat - offsetX;
    if (beat % phraseEvery === 0) lines.phrases.push(x);
    else if (beat % barEvery === 0) lines.bars.push(x);
    else if (showBeats) lines.beats.push(x);
    if (fine) for (let part = 1; part * fine < 1 - 1e-6; part++) lines.fine.push(x + part * fine * pixelsPerBeat);
  }
  return lines;
}

export function drawGrid(ctx, { width, height, offsetX, offsetY, pixelsPerBeat, trackHeight, tracks, isSilent, snapSize }) {
  ctx.fillStyle = globalStyleCache.get('--zenith-bg-primary') || '#050507';
  ctx.fillRect(0, 0, width, height);

  const phrase = BEATS_PER_BAR * BARS_PER_PHRASE * pixelsPerBeat;
  if (phrase >= 24) {
    ctx.fillStyle = ink(0.028);
    for (let i = Math.floor(offsetX / phrase); i * phrase < offsetX + width; i++) {
      if (i % 2) ctx.fillRect(i * phrase - offsetX, 0, phrase, height);
    }
  }

  const borders = [];
  tracks.forEach((track, i) => {
    const y = i * trackHeight - offsetY;
    if (y + trackHeight < 0 || y > height) return;
    borders.push(y + trackHeight);
    if (!isSilent(track) && !track.locked) return;
    ctx.fillStyle = shade(0.3);
    ctx.fillRect(0, y, width, trackHeight);
  });

  const lines = gridLines({ width, offsetX, pixelsPerBeat, snapSize });
  verticals(ctx, lines.fine, 0, height, ink(0.035));
  verticals(ctx, lines.beats, 0, height, ink(0.065));
  verticals(ctx, lines.bars, 0, height, ink(0.13));
  verticals(ctx, lines.phrases, 0, height, ink(0.3));
  horizontals(ctx, borders, 0, width, ink(0.12));
}

export function snapToGrid(value, snapSize, enabled = true) {
  if (!enabled) return value;
  return Math.round(value / snapSize) * snapSize;
}
