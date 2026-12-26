/**
 * The ground under the clips. Songs are built in phrases of four bars, so those carry the weight: their lines
 * are the firm ones and every other phrase lies on a lighter ground. Bars and beats step back behind the clips.
 */

import { globalStyleCache } from '@/lib/rendering/StyleCache';
import { horizontals, verticals } from '@/lib/rendering/crisp';
import { BARS_PER_PHRASE, BEATS_PER_BAR, timeLines } from '@/lib/rendering/timeGrid';
import { groove, ink, shade } from '@/lib/rendering/themeInk';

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

  const fine = snapSize > 0 && snapSize < 1 ? snapSize : 1;
  for (const { ink: strength, at } of timeLines(offsetX / pixelsPerBeat, (offsetX + width) / pixelsPerBeat, pixelsPerBeat, fine)) {
    verticals(ctx, at.map((beat) => beat * pixelsPerBeat - offsetX), 0, height, groove(strength));
  }
  horizontals(ctx, borders, 0, width, groove(0.12));
}

export function snapToGrid(value, snapSize, enabled = true) {
  if (!enabled) return value;
  return Math.round(value / snapSize) * snapSize;
}
