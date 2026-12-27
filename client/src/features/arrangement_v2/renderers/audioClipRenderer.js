/** A recording on the arrangement. */

import { horizontals, scaleOf } from '@/lib/rendering/crisp';
import { lift } from '@/lib/rendering/themeInk';
import { clipColors, drawClipFrame } from './clipFrame';
import { drawFades, fadeWidths } from './fades';
import { drawWaveform } from './waveform';

/** Where each pixel of the clip is in the recording, in seconds after its first one; null when they all last equally long. */
function curvedTime(tempo, { startTime, duration }, pixelsPerBeat, rate) {
  if (!tempo.moves || tempo.changes(startTime, startTime + duration).length < 2) return null;
  const from = tempo.secondsAt(startTime);
  return (pixel) => (tempo.secondsAt(startTime + pixel / pixelsPerBeat) - from) * rate;
}

/**
 * @param {AudioBuffer|null} buffer null while the recording is still loading
 * @param {TempoMap} tempo tempo of the song: a recording keeps its speed, so a faster place draws it wider
 */
export function renderAudioClip(ctx, buffer, tempo, clip, box, options) {
  const scale = scaleOf(ctx);
  const { pixelsPerBeat, visibleWidth } = options;
  const colors = clipColors(clip, options.track, 'accent-cool');
  drawClipFrame(ctx, { ...options, clip, kind: 'audio', colors, scale }, box, (area) => {
    if (!buffer) {
      if (!options.loadingLabel || area.width < 60) return;
      ctx.fillStyle = lift(0.45);
      ctx.font = '11px Archivo, Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(options.loadingLabel, area.x + area.width / 2, area.y + area.height / 2);
      return;
    }

    const fades = fadeWidths(clip, pixelsPerBeat);
    const rate = Number(clip.playbackRate) > 0 ? Number(clip.playbackRate) : 1;
    horizontals(ctx, [area.y + area.height / 2], area.x, area.width, colors.content(0.35));
    ctx.fillStyle = colors.content(0.9);
    drawWaveform(ctx, buffer, {
      x: area.x, y: area.y + 3, width: area.width, height: area.height - 6, scale, visibleWidth,
      secondsPerPixel: (60 / tempo.bpmAt(clip.startTime) / pixelsPerBeat) * rate,
      secondsAt: curvedTime(tempo, clip, pixelsPerBeat, rate),
      offset: clip.sampleOffset || 0,
      gain: Number.isFinite(clip.gain) ? clip.gain : 0,
      ...fades
    });
    drawFades(ctx, area, fades, { line: colors.content(1), under: colors.body });
  });
}
