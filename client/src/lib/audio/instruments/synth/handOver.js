/**
 * A mono sound gets a new voice for every note that starts with no key down, so the same note always hits the same
 * way. The voice before it ends at that moment, not when this is called: notes are planned ahead of time.
 * It fades while the new one comes up: 5 ms, or up to 30 ms for a sound that swells, which would leave a hole.
 * @param {Set} leaving voices on their way out, for whoever has to silence everything at once
 */
export function handOver(voice, next, time, leaving) {
  const { context, masterVolume, amplitudeEnvelope } = voice;
  const end = time + Math.min(0.03, Math.max(0.005, amplitudeEnvelope.attack));
  voice.masterGain.gain.setValueAtTime(masterVolume, time);
  voice.masterGain.gain.linearRampToValueAtTime(0, end);
  if (!(voice.stopsAt <= end)) voice.stopSources(end);
  next.lastPlayedFreq = voice.lastPlayedFreq; // the glide still comes from the note before

  leaving.add(voice);
  const over = context.createConstantSource();
  over.onended = () => {
    leaving.delete(voice);
    voice.dispose();
  };
  over.start(time);
  over.stop(end);
}

export function silence(leaving) {
  leaving.forEach((voice) => voice.dispose());
  leaving.clear();
}
