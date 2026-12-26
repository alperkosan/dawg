import { originalOf } from '@/lib/audio/effects/make-room/settings';
import { getAutomationManager } from '@/lib/automation/AutomationManager';
import { noteNameToMidi } from '@/utils/noteUtils';

export const toMidi = (pitch) => (typeof pitch === 'string' ? noteNameToMidi(pitch) : pitch);

/** Pressure is taken once per note; the other lanes move on the automation stage. `step` is inside the pattern. */
export const pressureAt = (patternId, instrumentId, step) => getAutomationManager()
  .getLanes(originalOf(patternId), originalOf(instrumentId))
  .find((lane) => lane.ccNumber === 'aftertouch')
  ?.getValueAtTime(step) ?? null;

/** The settings of one note as the instruments take them. Playback and rendering both use this. */
export function noteExpression(note, { secondsPerStep, duration, aftertouch = null }) {
  const params = {};
  for (const key of ['pan', 'modWheel', 'aftertouch']) {
    if (note[key] !== undefined && note[key] !== null) params[key] = note[key];
  }
  if (aftertouch !== null) params.aftertouch = aftertouch;
  if (Array.isArray(note.pitchBend) && note.pitchBend.length) params.pitchBend = note.pitchBend;

  let length = duration;
  const semitones = note.slideEnabled === true && note.slideTargetPitch != null
    ? toMidi(note.slideTargetPitch) - toMidi(note.pitch ?? note.note ?? 60)
    : 0;
  if (semitones) {
    params.slide = { cents: semitones * 100, after: duration, duration: (note.slideDuration || 1) * secondsPerStep };
    length += params.slide.duration;
  }
  return {
    params: Object.keys(params).length ? params : null,
    duration: length,
    releaseVelocity: note.releaseVelocity ?? null
  };
}

/** Which of the two pressures does something to this instrument, and what: { modWheel?, aftertouch? }. */
export function noteControls(instrument, live) {
  if (!instrument) return {};
  if (instrument.type === 'zenith') {
    const wired = (source) => (live?.preset?.modulation || []).some((r) => r.enabled !== false && r.amount && r.source === source);
    return { ...(wired('mod_wheel') && { modWheel: 'modWheel' }), ...(wired('aftertouch') && { aftertouch: 'aftertouch' }) };
  }
  const { type, multiSamples, filterType, filterCutoff } = instrument;
  const filtered = type !== 'sample' || multiSamples?.length > 0
    || Boolean(filterType && filterCutoff && !(filterType === 'lowpass' && filterCutoff >= 19900));
  return filtered ? { modWheel: 'filter', aftertouch: 'resonance' } : {};
}
