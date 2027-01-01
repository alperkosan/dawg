/**
 * Notes of one pitch that overlap on a poly sound, in the studio as in an export: each has a voice of its own, and
 * each end lets go of the one that began first.
 *
 * An instrument keeps `noteQueues`, Map(note -> voices that wait for their end), and `voices`, Map(note -> the voice
 * that began last). An earlier voice that is still held is in there as well, with itself as its key.
 */
export function queueNote(queues, note, voice) {
  if (!queues.has(note)) queues.set(note, []);
  queues.get(note).push(voice);
}

/** The voice this end is for, or undefined when nothing waits for one. */
export const nextToEnd = (queues, note) => queues.get(note)?.shift();

/** Frees the key for the next voice. The order stays as it is: it says who has to make way first. */
export function stepAside(voices, note) {
  const all = [...voices];
  voices.clear();
  for (const [key, voice] of all) voices.set(key === note ? voice : key, voice);
}

/** Lets go of an earlier voice, while a later one of its pitch goes on. */
export function endEarlier(instrument, voice, time, releaseVelocity) {
  const { voices, voiceTimeouts, _releasingVoices: leaving, audioContext } = instrument;
  if (!voices.delete(voice)) return; // it had to make way for another note
  voice.noteOff(time, releaseVelocity);
  leaving.add(voice);
  voiceTimeouts.set(voice, setTimeout(() => {
    leaving.delete(voice);
    voiceTimeouts.delete(voice);
    voice.dispose();
  }, Math.max(0, voice.stopsAt - audioContext.currentTime) * 1000));
}

/** What sounds between Mono and Poly ends there: the ends still to come would look for it in the other one. */
export function endBeforeModeChange(instrument, voiceMode = 'poly') {
  if (voiceMode !== (instrument.preset?.voiceMode ?? 'poly')) instrument.noteOff(null);
}
