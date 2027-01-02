import { useEffect, useMemo, useState } from 'react';
import { beatAt } from '@/components/plugins/kit/result/capture';
import { followInsert } from '@/lib/audio/effects/songTempo';
import { speakers } from '@/lib/audio/speakers';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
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

/**
 * Another channel, listened to from beside: its sound leads into nothing that is heard. An input of the plugin would be a way for sound,
 * and a kick shown with a bass that ducks under it would be a circle.
 */
export function useOther(effectNode, trackId, seconds = 3) {
  const [ring, setRing] = useState(null);
  useEffect(() => {
    const context = effectNode?.context, output = trackId && AudioEngineGlobal.get()?.mixerInserts?.get(trackId)?.output;
    if (!output || !context) { setRing(null); return undefined; }
    const own = new SoundRing(context.sampleRate, seconds), node = new AudioWorkletNode(context, 'meter-processor', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' }), mute = context.createGain();
    mute.gain.value = 0;
    node.port.onmessage = ({ data }) => { if (data.type === 'sound') own.push(data); };
    node.port.postMessage({ type: 'watch', on: true });
    output.connect(node); node.connect(mute).connect(speakers(context)); // unheard, but only what leads to the end is run
    setRing(own);
    return () => { try { output.disconnect(node); } catch { /* the channel is gone */ } node.port.postMessage({ type: 'watch', on: false }); node.disconnect(); mute.disconnect(); };
  }, [effectNode, trackId, seconds]);
  return ring;
}

/** The beat of the song at a frame of the audio clock, null while it stands still. */
export const beatOf = ({ clock, ring }, frame) => (clock ? beatAt(clock, frame / ring.rate - clock.time) : null);
