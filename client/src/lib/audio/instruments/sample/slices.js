/**
 * Cutting one recording into pieces that are played from the keys.
 * `slices` on an instrument holds the cut points as places in the recording, 0 to 1. The pieces between them
 * sit on neighbouring keys: the first on C4, the next on C#4, and so on, each at its recorded pitch.
 */
export const FIRST_SLICE_NOTE = 60;
export const MAX_CUTS = 63; // 64 pieces: C4 up to D#9
const SHORTEST = 0.01; // seconds

/** Sorted cut points, without doubles and without any at the very edge. */
export function cleanSlices(points, seconds) {
  const gap = Math.min(0.5, SHORTEST / (seconds || 1));
  const kept = [];
  for (const p of [...(points || [])].filter((x) => x >= gap && x <= 1 - gap).sort((a, b) => a - b)) {
    if (!kept.length || p - kept.at(-1) >= gap) kept.push(p);
  }
  return kept.slice(0, MAX_CUTS);
}

/** The pieces inside the playback window, in the order of the recording; empty when nothing is cut. */
export function sliceWindows({ slices, sampleStart = 0, sampleEnd = 1 } = {}) {
  if (!slices?.length) return [];
  const edges = [sampleStart, ...slices.filter((p) => p > sampleStart && p < sampleEnd), sampleEnd];
  return edges.slice(1).map((end, i) => ({ start: edges[i], end }));
}

export const noteOfSlice = (index) => FIRST_SLICE_NOTE + index;

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const keyName = (note) => `${NAMES[note % 12]}${Math.floor(note / 12) - 1}`;

/**
 * The pieces as notes, one after the other as they sound in the recording. A loop of up to about eight bars is
 * fitted to 1, 2, 4 or 8 bars of the song, so it follows the song's tempo; anything longer keeps its own timing.
 */
export function sliceNotes(instrument, seconds, bpm) {
  const { sampleStart = 0, sampleEnd = 1, reverse } = instrument;
  const span = sampleEnd - sampleStart;
  const played = (seconds * span * bpm * 4) / 60; // steps
  const steps = played > 180 ? played : 2 ** Math.max(2, Math.round(Math.log2(played)));
  const at = (place) => Math.round((place / span) * steps * 4) / 4;
  const notes = sliceWindows(instrument).map(({ start, end }, i) => {
    const from = at(reverse ? sampleEnd - end : start - sampleStart);
    const length = Math.max(0.25, at(reverse ? sampleEnd - start : end - sampleStart) - from);
    return { id: `slice_${Date.now().toString(36)}_${i}`, startTime: from, time: from, pitch: noteOfSlice(i), length, visualLength: length, duration: length, velocity: 100, muted: false };
  });
  return { notes: notes.sort((a, b) => a.startTime - b.startTime), steps };
}

/** Number of the piece that holds this place in the recording, or -1. */
export const sliceAt = (instrument, place) => sliceWindows(instrument).findIndex((w) => place >= w.start && place < w.end);

/** Cut points right before every hit in the recording. */
export function detectSlices(buffer) {
  const { sampleRate, length } = buffer;
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  const hop = Math.max(1, Math.round(sampleRate * 0.003));
  const frames = Math.floor(length / hop);
  // Two ears: the whole sound, and its bright part, where a soft hat shows up over a ringing bass
  const loud = new Float32Array(frames);
  const bright = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    for (const x of channels) {
      for (let i = f * hop; i < (f + 1) * hop; i++) {
        const d = x[i] - (i ? x[i - 1] : 0);
        loud[f] += x[i] * x[i];
        bright[f] += d * d;
      }
    }
  }
  const window = 4; // frames compared on either side: 12 ms, longer than one wave of a snare
  const rise = (energy) => {
    const floor = energy.reduce((a, b) => Math.max(a, b), 0) * 1e-4 + 1e-9; // 40 dB under the peak counts as silence
    const mean = (from) => {
      let sum = 0;
      for (let i = from; i < from + window; i++) sum += energy[i] || 0;
      return sum / window;
    };
    return (f) => Math.log10((mean(f) + floor) / (mean(f - window) + floor));
  };
  const rises = [rise(loud), rise(bright)];
  const strength = Float32Array.from({ length: frames }, (_, f) => Math.max(...rises.map((r) => r(f))));

  const apart = Math.round(0.06 / 0.003); // hits closer than 60 ms are one hit
  const found = [];
  for (let f = window; f < frames - window; f++) {
    if (strength[f] < 0.5) continue; // at least 5 dB up
    let top = true;
    for (let g = Math.max(0, f - apart); g <= Math.min(frames - 1, f + apart) && top; g++) {
      top = g < f ? strength[g] < strength[f] : strength[g] <= strength[f];
    }
    if (top) found.push({ place: (f * hop) / length, strength: strength[f] });
  }
  const strongest = found.sort((a, b) => b.strength - a.strength).slice(0, MAX_CUTS);
  return cleanSlices(strongest.map((x) => x.place), length / sampleRate);
}
