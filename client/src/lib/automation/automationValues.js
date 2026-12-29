/**
 * What the automation lanes do to the sound at a given moment.
 *
 * Live playback and rendering both read the lanes through this file, so an export
 * carries the same movement as the studio.
 */
export const NEUTRAL = Object.freeze({
  gain: 1, // volume x expression
  pan: 0, // -1 .. 1
  cutoff: 20000, // Hz
  resonance: 0, // 0 .. 1
  bend: 0, // cents
  vibrato: 0 // cents
});

const BEND_RANGE = 200; // cents the pitch wheel covers in each direction
const VIBRATO_RANGE = 50; // cents at a full modulation wheel

/** Lanes that change the sound of any instrument. The others are kept, but not offered. */
export const WORKING_LANES = [7, 11, 10, 74, 71, 'pitchBend', 1];

const TO_VALUES = {
  7: (v, out) => { out.gain *= v / 127; },
  11: (v, out) => { out.gain *= v / 127; },
  10: (v, out) => { out.pan = v < 64 ? (v - 64) / 64 : (v - 64) / 63; },
  74: (v, out) => { out.cutoff = 20 * 1000 ** (v / 127); },
  71: (v, out) => { out.resonance = v / 127; },
  pitchBend: (v, out) => { out.bend = (v < 0 ? v / 8192 : v / 8191) * BEND_RANGE; },
  1: (v, out) => { out.vibrato = (v / 127) * VIBRATO_RANGE; }
};

/** One value of one lane, on its own. */
export function valueOf(ccNumber, value) {
  if (!TO_VALUES[ccNumber]) return null;
  const out = { ...NEUTRAL };
  TO_VALUES[ccNumber](value, out);
  return out;
}

/** Steps after which a pattern starts over. */
export const patternSteps = (pattern) => pattern?.settings?.length || pattern?.length || 64;

/** Where each instrument plays which pattern: instrumentId -> [{ patternId, start, end, offset, length }], in steps. */
export function patternPlan(patternId, pattern) {
  return new Map(Object.keys(pattern?.data || {}).map((instrumentId) => [
    instrumentId, [{ patternId, start: 0, end: Infinity, offset: 0, length: Infinity }]
  ]));
}

export function songSegment(clip, pattern) {
  const length = patternSteps(pattern);
  const start = (Number(clip.startTime) || 0) * 4;
  return {
    patternId: clip.patternId,
    start,
    end: start + (Number(clip.duration) * 4 || length),
    offset: Number(clip.patternOffset || clip.offset || 0),
    length
  };
}

export function localStep(segment, step) {
  const local = segment.offset + (step - segment.start);
  return segment.length === Infinity ? local : local % segment.length;
}

export function songPlan(clips, patterns) {
  const plan = new Map();
  for (const clip of clips) {
    const pattern = clip.type === 'audio' ? null : patterns[clip.patternId];
    if (!pattern) continue;
    const segment = songSegment(clip, pattern);
    for (const [instrumentId, notes] of Object.entries(pattern.data || {})) {
      if (!notes?.length) continue;
      if (!plan.has(instrumentId)) plan.set(instrumentId, []);
      plan.get(instrumentId).push(segment);
    }
  }
  plan.forEach((segments) => segments.sort((a, b) => a.start - b.start));
  return plan;
}

/** The pattern playing at `step` and the step inside it. After a clip its last moment goes on, under the tail. */
function placeAt(segments, step) {
  let segment = segments[0];
  for (const next of segments) {
    if (next.start > step + 1e-6) break;
    segment = next;
  }
  const held = Math.max(segment.start, Math.min(step, segment.end - 0.001));
  return { patternId: segment.patternId, step: localStep(segment, held) };
}

/** @param getLanes (patternId, instrumentId) => AutomationLane[] */
export function valuesAt(segments, instrumentId, step, getLanes) {
  const place = placeAt(segments, step);
  let out = NEUTRAL;
  for (const lane of getLanes(place.patternId, instrumentId)) {
    const value = TO_VALUES[lane.ccNumber] ? lane.getValueAtTime(place.step) : null;
    if (value === null) continue;
    if (out === NEUTRAL) out = { ...NEUTRAL };
    TO_VALUES[lane.ccNumber](value, out);
  }
  return out;
}

/** Which parts of the stage this instrument will need, so that they are there before the first note. */
export function partsNeeded(segments, instrumentId, getLanes) {
  const used = new Set();
  new Set(segments.map((s) => s.patternId)).forEach((patternId) => {
    getLanes(patternId, instrumentId).forEach((lane) => { if (lane.getPoints().length) used.add(lane.ccNumber); });
  });
  return { any: used.size > 0, filter: used.has(74) || used.has(71), pitch: used.has('pitchBend') || used.has(1) };
}
