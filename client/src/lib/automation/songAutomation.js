/**
 * Automation clips: a curve in the arrangement that moves one control of the studio.
 *
 * What is drawn, what is heard live and what is exported all come from here. Times are in beats of the song.
 * Values are positions of the control, 0 to 1, so that a straight line is a turn of the knob at even speed,
 * also where the control itself counts in Hz or in dB.
 *
 * A clip: { type: 'automation', startTime, duration, offset, muted, target, points }
 * A point: { time, value, bend?, hold? }, time from the start of the curve; bend and hold shape the way to the next.
 * A target: { kind, channelId | instrumentId, effectId?, key, label, owner, min, max, curve?, step?, options?, names?, unit? }
 */
import { clamp, fromPos, toPos } from '@/components/plugins/kit/units';
import { dbToPosition, positionToDb } from '@/lib/utils/levelScale';

const STEEP = 6; // how sharp a full bend is
const EPS = 1e-6;

/** Which control a target is; clips with the same one follow each other. */
export const targetId = ({ kind, channelId, instrumentId, effectId, key }) =>
  [kind, channelId ?? instrumentId, effectId, key].filter((part) => part !== undefined && part !== null).join(':');

/** Position of a control from its value, and back. A choice has as many places as options. */
export function positionOf(target, value) {
  if (target.options) return Math.max(0, target.options.indexOf(value)) / Math.max(1, target.options.length - 1);
  if (target.curve === 'fader') return clamp(dbToPosition(Number(value) || 0, target.min, target.max), 0, 1);
  return toPos(Number(value) || 0, target.min, target.max, target.curve);
}

export function valueOf(target, position) {
  if (target.options) return target.options[Math.round(clamp(position, 0, 1) * (target.options.length - 1))];
  if (target.curve === 'fader') return positionToDb(clamp(position, 0, 1), target.min, target.max);
  const value = fromPos(position, target.min, target.max, target.curve);
  return target.step ? clamp(Math.round(value / target.step) * target.step, target.min, target.max) : value;
}

/** The way from 0 to 1. A bend above zero leaves early and arrives slowly, one below zero the other way round. */
export function eased(part, bend = 0) {
  if (Math.abs(bend) < 0.005) return part;
  const k = -bend * STEEP;
  return Math.expm1(k * part) / Math.expm1(k);
}

/** The bend that makes a way pass through `middle` halfway. */
export function bendThrough(middle) {
  const m = clamp(middle, 0.02, 0.98);
  return clamp((2 * Math.log(m / (1 - m))) / STEEP, -1, 1);
}

/** Position of a curve at a time; before the first and after the last point their values hold. */
export function curveAt(points, time) {
  if (!points?.length) return null;
  let low = 0;
  let high = points.length; // the first point after `time`
  while (low < high) {
    const middle = (low + high) >> 1;
    if (points[middle].time <= time + EPS) low = middle + 1;
    else high = middle;
  }
  if (low === 0) return points[0].value;
  const from = points[low - 1];
  const to = points[low];
  if (!to || from.hold) return from.value;
  const span = to.time - from.time;
  return span < EPS ? to.value : from.value + (to.value - from.value) * eased(clamp((time - from.time) / span, 0, 1), from.bend);
}

export const isAutomation = (clip) => clip?.type === 'automation' && Boolean(clip.target);

/**
 * What moves what in a song: targetId -> { target, clips }, clips in order.
 * A muted clip or track moves nothing. A solo does not count: it chooses what is heard, not how it sounds.
 */
export function automationPlan(clips = [], tracks = []) {
  const off = new Set(tracks.filter((track) => track.muted).map((track) => track.id));
  const plan = new Map();
  for (const clip of clips) {
    if (!isAutomation(clip) || clip.muted || off.has(clip.trackId) || !clip.points?.length) continue;
    const id = targetId(clip.target);
    if (!plan.has(id)) plan.set(id, { id, target: clip.target, clips: [] });
    plan.get(id).clips.push(clip);
  }
  plan.forEach((lane) => lane.clips.sort((a, b) => a.startTime - b.startTime));
  return plan;
}

const within = (clip, beat) => curveAt(clip.points, (clip.offset || 0) + clamp(beat - clip.startTime, 0, clip.duration));

/**
 * Position a lane gives at a beat, or null before its first clip, where the control stands as it was set.
 * Where clips overlap the one that began last counts; after a clip its last value stays.
 */
export function laneAt({ clips }, beat) {
  let current = null;
  let past = null;
  for (const clip of clips) {
    if (clip.startTime > beat + EPS) break;
    if (clip.startTime + clip.duration > beat + EPS) current = clip;
    else if (!past || clip.startTime + clip.duration >= past.startTime + past.duration) past = clip;
  }
  const clip = current || past;
  return clip ? within(clip, beat) : null;
}

/** Value of the control at a beat, or undefined before its first clip. */
export function laneValueAt(lane, beat) {
  const position = laneAt(lane, beat);
  return position === null ? undefined : valueOf(lane.target, position);
}
