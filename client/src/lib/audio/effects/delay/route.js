import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { playsInto } from '@/lib/audio/padRoutes';

/** Decide from the whole project, even in pattern mode or with a muted clip. */
export function routeOf(id, tracks, instruments = useInstrumentsStore.getState().instruments, clips = useArrangementStore.getState().arrangementClips) {
  const own = instruments.some((i) => playsInto(i, id)) ||
    clips.some((c) => c.type === 'audio' && (c.mixerChannelId || c.channelId) === id);
  const send = !own && id !== 'master' && tracks.some((t) => t.id !== id && t.sends?.some((s) => s.busId === id));
  return { own, send };
}
