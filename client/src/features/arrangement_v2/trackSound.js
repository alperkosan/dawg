/**
 * Which fader a track of the arrangement has in its hand.
 *
 * A track only places clips: a pattern sounds through the mixer channels of its instruments, a recording through the channel
 * it is routed to, an automation clip not at all. Only a recording without a channel plays through the track itself, by the
 * rule of AudioClipScheduler.routeOf. So the header turns the fader that is really in the way, or none.
 */
import { useMemo } from 'react';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';

const SILENT = { kind: 'none', channels: [] };

/**
 * @param clips those of one track
 * @returns {{ kind: 'none' | 'own' | 'channel' | 'several', channels: string[] }}
 *   own: recordings without a channel, moved by the track itself (`channels` are the others on it, which it does not move)
 */
export function soundOf(clips, { patterns = {}, channelOf = new Map(), has = () => false }) {
  const channels = new Set();
  let own = false;
  for (const clip of clips) {
    if (clip.type === 'automation') continue;
    if (clip.type === 'pattern' || (!clip.type && clip.patternId)) {
      for (const [id, notes] of Object.entries(patterns[clip.patternId]?.data || {})) {
        if (notes?.length && channelOf.has(id)) channels.add(channelOf.get(id) || 'master');
      }
      continue;
    }
    const routed = clip.mixerChannelId || clip.channelId;
    if (routed && has(routed)) channels.add(routed);
    else own = true;
  }
  if (own) return { kind: 'own', channels: [...channels] };
  if (!channels.size) return SILENT;
  // The master is everyone's: a track does not turn it
  return { kind: channels.size === 1 && !channels.has('master') ? 'channel' : 'several', channels: [...channels] };
}

const idsOf = (state) => state.mixerTracks.map((track) => track.id).join('\n');

/** trackId -> what soundOf says of it */
export function useTrackSounds(clips) {
  const patterns = useArrangementStore((state) => state.patterns);
  const instruments = useInstrumentsStore((state) => state.instruments);
  const ids = useMixerStore(idsOf); // not the tracks: they are new at every move of a fader
  return useMemo(() => {
    const known = new Set(['master', ...ids.split('\n')]);
    const around = { patterns, channelOf: new Map(instruments.map((inst) => [inst.id, inst.mixerTrackId])), has: (id) => known.has(id) };
    const byTrack = new Map();
    for (const clip of clips) byTrack.set(clip.trackId, [...(byTrack.get(clip.trackId) || []), clip]);
    return new Map([...byTrack].map(([id, list]) => [id, soundOf(list, around)]));
  }, [clips, patterns, instruments, ids]);
}
