import { useEffect, useState } from 'react';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { isRecorded, loadRecordings } from '@/lib/audio/synth/recordedOsc';

/** Fetches the recordings of these oscillators; the value changes once they are there. */
export function useRecordings(oscillators) {
  const [loaded, setLoaded] = useState(0);
  const wanted = oscillators.filter((osc) => osc.enabled && isRecorded(osc)).map(({ recording }) => recording).join();
  useEffect(() => {
    const context = AudioEngineGlobal.get()?.audioContext;
    if (!wanted || !context) return undefined;
    let here = true;
    loadRecordings(oscillators, context).then(() => here && setLoaded((n) => n + 1), () => {});
    return () => { here = false; };
  }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps
  return loaded;
}
