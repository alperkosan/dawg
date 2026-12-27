import { useEffect, useMemo } from 'react';
import { songTiming, syncEffects } from '@/lib/audio/effects/songTempo';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { usePlugin } from '../kit';

/**
 * usePlugin for a beat-based plugin: `p.v.bpm` is the song tempo. The audio engine keeps the
 * processor on the song (songTempo.js); this only shows the tempo and hands over when sync is
 * switched. `isOn(settings)` false = the plugin runs at its own stored tempo.
 */
export function useSongPlugin(props, isOn) {
  const bpm = usePlaybackStore((s) => s.bpm);
  const { effect, effectNode, definition } = props;
  const settings = effect.settings;
  const on = Boolean(bpm) && (!isOn || isOn({ ...definition.defaultSettings, ...settings }));

  // The tempo is laid over the settings rather than set, so it never becomes an undo step
  const timed = useMemo(() => (on ? { ...effect, settings: { ...settings, bpm } } : effect), [on, effect, settings, bpm]);
  const p = usePlugin({ ...props, effect: timed });

  const tempo = p.v.bpm;
  useEffect(() => {
    const param = effectNode?.parameters?.get?.('bpm');
    const heard = on ? songTiming(effectNode?.context).bpm ?? tempo : tempo; // the song may be moving it
    if (param && Number.isFinite(heard)) param.setValueAtTime(heard, effectNode.context.currentTime);
    const timer = setTimeout(syncEffects, 60); // bar position, once the switch has reached the processor
    return () => clearTimeout(timer);
  }, [on, tempo, effectNode]);

  return p;
}
