import { useEffect, useMemo } from 'react';
import { beatAt } from '@/components/plugins/kit/result/capture';
import { followInsert } from '@/lib/audio/effects/songTempo';
import { useNodeMessages } from '../kit';
import { SoundRing } from './SoundRing';

/** What passes through the plugin while its window is open. `sound.clock`: where the song is, or null while it stands still. */
export function useSound(effectNode, seconds = 3, onMessage = null) {
  const sound = useMemo(() => ({ ring: new SoundRing(effectNode?.context?.sampleRate || 48000, seconds), clock: null }), [effectNode, seconds]);
  useNodeMessages(effectNode, (m) => { if (m.type === 'sound') sound.ring.push(m); else onMessage?.(m); });
  useEffect(() => {
    if (!effectNode?.port) return undefined;
    effectNode.port.postMessage({ type: 'watch', on: true });
    const leave = followInsert(effectNode, (clock) => { sound.clock = clock; });
    return () => { leave(); effectNode.port.postMessage({ type: 'watch', on: false }); };
  }, [effectNode, sound]);
  return sound;
}

/** The beat of the song at a frame of the audio clock, null while it stands still. */
export const beatOf = ({ clock, ring }, frame) => (clock ? beatAt(clock, frame / ring.rate - clock.time) : null);
