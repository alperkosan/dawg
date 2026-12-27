import { clipLevel } from '@/lib/audio/clipFades';

/** Loudest and lowest sample of each block, so a far zoomed-out clip still shows every peak without reading it all again. */
const BLOCK = 64;
const peaksOf = new WeakMap();

export function blockPeaks(buffer) {
  let peaks = peaksOf.get(buffer);
  if (peaks) return peaks;
  const channels = Array.from({ length: buffer.numberOfChannels || 1 }, (_, c) => buffer.getChannelData(c));
  const blocks = Math.ceil(channels[0].length / BLOCK);
  peaks = { min: new Float32Array(blocks), max: new Float32Array(blocks), channels };
  for (let b = 0; b < blocks; b++) {
    let min = Infinity;
    let max = -Infinity;
    for (const data of channels) {
      for (let i = b * BLOCK, end = Math.min(i + BLOCK, data.length); i < end; i++) {
        if (data[i] < min) min = data[i];
        if (data[i] > max) max = data[i];
      }
    }
    peaks.min[b] = min;
    peaks.max[b] = max;
  }
  peaksOf.set(buffer, peaks);
  return peaks;
}

/** Lowest and loudest sample between two positions */
export function peakBetween(peaks, from, to) {
  let min = Infinity;
  let max = -Infinity;
  if (to - from >= BLOCK * 2) {
    const last = Math.min(peaks.max.length, Math.ceil(to / BLOCK));
    for (let b = Math.floor(from / BLOCK); b < last; b++) {
      if (peaks.min[b] < min) min = peaks.min[b];
      if (peaks.max[b] > max) max = peaks.max[b];
    }
  } else {
    for (const data of peaks.channels) {
      for (let i = Math.floor(from), end = Math.min(data.length, Math.max(i + 1, Math.ceil(to))); i < end; i++) {
        if (data[i] < min) min = data[i];
        if (data[i] > max) max = data[i];
      }
    }
  }
  return min > max ? null : [min, max];
}

/**
 * The waveform as it will sound: at its place in time, with the clip's gain and fades. One column per device
 * pixel, only where it can be seen. `secondsAt(pixel)` instead of `secondsPerPixel` where the tempo moves in the clip.
 */
export function drawWaveform(ctx, buffer, { x, y, width, height, scale, visibleWidth, secondsPerPixel, secondsAt = null, offset = 0, gain = 0, fadeIn = 0, fadeOut = 0 }) {
  const peaks = blockPeaks(buffer);
  const perColumn = (secondsPerPixel / scale) * buffer.sampleRate;
  const start = offset * buffer.sampleRate;
  const left = Math.round(x * scale);
  const first = Math.max(0, -left);
  const last = Math.min(Math.round(width * scale), Math.ceil(visibleWidth * scale) - left);
  const middle = y + height / 2;
  const loud = 10 ** (gain / 20) * (height / 2);
  const pixel = 1 / scale;
  const fades = { length: width, fadeIn, fadeOut };
  for (let column = first; column < last; column++) {
    const from = secondsAt ? start + secondsAt(column / scale) * buffer.sampleRate : start + column * perColumn;
    const to = secondsAt ? start + secondsAt((column + 1) / scale) * buffer.sampleRate : from + perColumn;
    if (from >= peaks.channels[0].length) break;
    const peak = to > 0 && peakBetween(peaks, Math.max(0, from), to);
    if (!peak) continue;
    const at = column / scale;
    const fade = clipLevel(at, fades);
    const top = Math.max(-height / 2, -peak[1] * loud * fade);
    const bottom = Math.min(height / 2, -peak[0] * loud * fade);
    ctx.fillRect((left + column) / scale, middle + top, pixel, Math.max(pixel, bottom - top));
  }
}
