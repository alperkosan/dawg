import { useEffect, useMemo, useState } from 'react';
import { U } from '@/components/plugins/kit';
import { fetchSound } from '@/lib/audio/fetchSound';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';

export const pan = { show: (x) => (Math.abs(x) < 0.01 ? 'C' : `${x < 0 ? 'L' : 'R'}${Math.round(Math.abs(x) * 100)}`), read: (t) => (/l/i.test(t) ? -1 : 1) * Math.abs(U.num.read(t)) / 100 };
export const semitones = { show: (x) => `${x > 0 ? '+' : ''}${x.toFixed(Math.abs(x % 1) > 0.05 ? 1 : 0)} st`, read: U.semi.read };

/** The audio behind the instrument: the one already playing, else read from its file. */
export function useBuffer(instrument, url = instrument.url) {
  const [buffer, setBuffer] = useState(null);
  useEffect(() => {
    const engine = AudioEngineGlobal.get();
    const instance = engine?.instruments?.get(instrument.id);
    const running = instance?.sampleBuffers?.get(url) || instance?.sampleBuffer;
    if (running?.getChannelData) {
      setBuffer(running);
      return undefined;
    }
    if (!url || !engine?.audioContext) return undefined;
    let gone = false;
    fetchSound(url).then((r) => r.arrayBuffer()).then((b) => engine.audioContext.decodeAudioData(b))
      .then((b) => !gone && setBuffer(b)).catch((e) => console.warn('Sample could not be read:', e));
    return () => { gone = true; };
  }, [instrument.id, url]);
  return buffer;
}

export function usePeaks(buffer, count = 480, seconds = Infinity) {
  return useMemo(() => {
    if (!buffer) return null;
    const data = buffer.getChannelData(0);
    const size = Math.min(data.length, seconds * buffer.sampleRate) / count;
    const peaks = Array.from({ length: count }, (_, i) => {
      let max = 0;
      for (let j = Math.floor(i * size); j < (i + 1) * size; j++) max = Math.max(max, Math.abs(data[j] || 0));
      return max;
    });
    return { peaks, top: Math.max(1e-4, ...peaks) };
  }, [buffer, count, seconds]);
}
