// Elementary, original diagnostic phrases. The fixture is independent of the
// candidate patch; a pair is comparable only when its fixture hash matches.
export const FIXTURE_VERSION = 'sqb-smoke-1';
export const PPQ = 960;
const beat = (value) => Math.round(value * PPQ);
const note = (at, pitch, velocity, length) => ({
  tick: beat(at), note: pitch, velocity, durationTicks: beat(length),
});

const phrases = {
  keys: { bpm: 96, beats: 8, tail: 5, events: [
    note(0, 60, 60, 0.5), note(1, 64, 92, 0.5), note(2, 67, 115, 0.5), note(3, 64, 80, 0.5),
    note(4, 60, 90, 3), note(4, 64, 80, 3), note(4, 67, 84, 3),
  ] },
  pluck: { bpm: 120, beats: 8, tail: 5, events: Array.from({ length: 16 }, (_, i) =>
    note(i / 2, [60, 67, 64, 72, 67, 64, 62, 65][i % 8], i % 4 === 3 ? 115 : i % 2 ? 64 : 96, 0.15)) },
  lead: { bpm: 100, beats: 8, tail: 5, events: [
    ...[60, 62, 67, 65, 64, 69, 67, 60].map((pitch, i) => note(i / 2, pitch, [85, 95, 100, 75, 105, 85, 115, 80][i], 0.4)),
    note(4, 60, 100, 1.25), note(5, 67, 95, 1.25), note(6, 64, 90, 1.5),
  ] },
  bass: { bpm: 140, beats: 8, tail: 5, events: [
    note(0, 36, 110, 0.75), note(1.5, 36, 80, 0.25), note(2, 39, 100, 1), note(3.5, 34, 92, 0.25),
    note(4, 36, 110, 1.25), note(5, 43, 95, 1.25), note(6, 39, 100, 1.5),
  ] },
  pad: { bpm: 88, beats: 8, tail: 10, events: [
    ...[48, 55, 60, 64].map((pitch) => note(0, pitch, 75, 4)),
    ...[50, 57, 62, 65].map((pitch) => note(4, pitch, 85, 4)),
  ] },
  fx: { bpm: 100, beats: 16, tail: 10, events: [note(0, 60, 100, 8), note(8, 60, 100, 8)] },
};

export function roleFixture(role, voiceMode = 'poly') {
  if (!Object.hasOwn(phrases, role)) throw new Error(`Unknown fixture role: ${role}`);
  if (!['mono', 'poly'].includes(voiceMode)) throw new Error(`Unknown voice mode: ${voiceMode}`);
  const source = phrases[role];
  // Chords cannot be compared with mono patches: use a separate explicit fixture
  // for the monophonic subrole; never drop notes during render.
  const events = voiceMode === 'mono' && ['keys', 'pad'].includes(role)
    ? source.events.filter((event, index, list) => index === 0 || event.tick !== list[index - 1].tick)
    : source.events;
  return {
    version: FIXTURE_VERSION, id: `${role}-${voiceMode}`, ppq: PPQ,
    bpm: source.bpm, beats: source.beats, preRollSeconds: 0.25, tailSeconds: source.tail,
    events: events.map((event, ordinal) => ({ ...event, ordinal })),
  };
}

export function scheduleFixture(fixture, sampleRate) {
  if (![44100, 48000, 96000].includes(sampleRate)) throw new Error('Unsupported sample rate');
  if (fixture.ppq !== PPQ || !Number.isFinite(fixture.bpm) || fixture.bpm <= 0 ||
      !Number.isFinite(fixture.beats) || fixture.beats <= 0 ||
      !Number.isFinite(fixture.preRollSeconds) || fixture.preRollSeconds < 0 ||
      !Number.isFinite(fixture.tailSeconds) || fixture.tailSeconds < 0 || !fixture.events?.length) throw new Error('Invalid fixture');
  const frame = (tick) => Math.round((fixture.preRollSeconds + tick / PPQ * 60 / fixture.bpm) * sampleRate);
  const startFrame = frame(0);
  const endFrame = frame(beat(fixture.beats));
  const ordinals = new Set();
  const events = fixture.events.flatMap((event) => {
    const { tick, note: midi, velocity, durationTicks, ordinal } = event;
    if (![tick, midi, velocity, durationTicks, ordinal].every(Number.isInteger) || tick < 0 || durationTicks <= 0 ||
        midi < 0 || midi > 127 || velocity < 1 || velocity > 127 || ordinal < 0 || ordinals.has(ordinal) ||
        tick + durationTicks > beat(fixture.beats)) throw new Error('Invalid MIDI fixture event');
    ordinals.add(ordinal);
    const on = frame(tick), off = frame(tick + durationTicks);
    if (off <= on) throw new Error('Duration shorter than one sample');
    return [{ type: 'on', frame: on, midi, velocity, ordinal }, { type: 'off', frame: off, midi, ordinal }];
  }).sort((a, b) => a.frame - b.frame || Number(a.type === 'on') - Number(b.type === 'on') || a.ordinal - b.ordinal);
  return { events, startFrame, endFrame, frameCount: endFrame + Math.ceil(fixture.tailSeconds * sampleRate), sampleRate };
}
