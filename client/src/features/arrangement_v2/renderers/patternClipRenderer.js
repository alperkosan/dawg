/** A pattern on the arrangement: its melody by pitch, its drums on lines of their own. */

import { hair, scaleOf, snap, verticals } from '@/lib/rendering/crisp';
import { ink, lift } from '@/lib/rendering/themeInk';
import { clipColors, drawClipFrame } from './clipFrame';

/** Below this span a melody of two neighbouring notes would jump from edge to edge */
const MIN_SPAN = 7;

/**
 * Where the notes lie, top to bottom, as fractions of the height: melody above, drums below when both play.
 * @returns {{drumsFrom: number, low: number, span: number}}
 */
export function clipLayout({ melody, drums, lanes }) {
  const drumsFrom = !drums.length ? 1 : !melody.length ? 0 : Math.max(0.5, 1 - lanes * 0.12);
  if (!melody.length) return { drumsFrom, low: 0, span: 1 };
  let low = Infinity;
  let high = -Infinity;
  for (const { note } of melody) {
    if (note < low) low = note;
    if (note > high) high = note;
  }
  const extra = Math.max(0, MIN_SPAN - (high - low));
  return { drumsFrom, low: low - extra / 2, span: high - low + extra };
}

function drawNotes(ctx, shown, clip, lengthBeats, area, { pixelsPerBeat, colors, visibleWidth, scale }) {
  const { melody, drums, lanes } = shown;
  const { drumsFrom, low, span } = clipLayout(shown);
  const padded = { y: area.y + 3, height: area.height - 6 };
  const offset = (clip.patternOffset || 0) / 4; // steps to beats
  const firstRound = Math.floor((offset + Math.max(0, -area.x) / pixelsPerBeat) / lengthBeats);
  const lastRound = Math.ceil((offset + clip.duration) / lengthBeats);

  const seams = [];
  for (let round = Math.max(1, firstRound); round < lastRound; round++) {
    const beat = round * lengthBeats - offset;
    if (beat > 0 && beat < clip.duration) seams.push(area.x + beat * pixelsPerBeat);
  }
  verticals(ctx, seams, area.y, area.height, ink(0.35));

  // One device pixel is kept free between two notes in a row, as long as there is room for it
  const gap = hair(scale);
  // Setting a colour is what costs here, so notes of about the same loudness share one
  const shades = Array.from({ length: 5 }, (_, i) => colors.content(0.55 + 0.45 * (i / 4)));
  let shade = -1;
  const place = (note, round, top, height) => {
    const start = round * lengthBeats - offset + note.time;
    if (note.time >= lengthBeats || start >= clip.duration || start + note.duration <= 0) return;
    const x = snap(area.x + start * pixelsPerBeat, scale);
    const end = snap(area.x + Math.min(clip.duration, start + note.duration) * pixelsPerBeat, scale);
    if (end < 0 || x > visibleWidth) return;
    const loud = Math.round(Math.min(1, note.velocity) * 4);
    if (loud !== shade) ctx.fillStyle = shades[shade = loud];
    ctx.fillRect(x, snap(top, scale), Math.max(gap, end - x > gap * 3 ? end - x - gap : end - x), Math.max(gap, snap(height, scale)));
  };

  const melodyHeight = padded.height * drumsFrom - (drums.length ? 3 : 0);
  const noteHeight = Math.max(2, Math.min(6, melodyHeight / (span + 1)));
  const laneHeight = (padded.height * (1 - drumsFrom)) / Math.max(1, lanes);
  const hitHeight = Math.max(1, Math.min(10, laneHeight * 0.7));
  for (let round = firstRound; round < lastRound; round++) {
    for (const note of melody) place(note, round, padded.y + (1 - (note.note - low) / span) * (melodyHeight - noteHeight), noteHeight);
    for (const note of drums) place(note, round, padded.y + padded.height * drumsFrom + note.lane * laneHeight + (laneHeight - hitHeight) / 2, hitHeight);
  }
}

/** @param {object} shown from clipNotes, or null when the pattern is gone */
export function renderPatternClip(ctx, shown, lengthBeats, clip, box, options) {
  const scale = scaleOf(ctx);
  const colors = clipColors(clip, options.track, 'accent-warm');
  const empty = !shown?.melody.length && !shown?.drums.length;
  drawClipFrame(ctx, { ...options, clip, kind: 'pattern', colors, scale }, box, (area) => {
    if (!empty) {
      drawNotes(ctx, shown, clip, Math.max(0.25, lengthBeats), area, { ...options, colors, scale });
    } else if (options.emptyLabel && area.width > 70) {
      ctx.fillStyle = lift(0.45);
      ctx.font = '11px Archivo, Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(options.emptyLabel, area.x + area.width / 2, area.y + area.height / 2);
    }
  });
}
