import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { playsInto } from '@/lib/audio/padRoutes';

const DRUM = /drum|davul|kick|\bkik\b|\bbd\b|snare|trampet|\bsd\b|clap|alkış|\bhats?\b|hi-?hat|\bzil\b|cymbal|crash|\bride\b|\brim|\btoms?\b|perc|perk|shaker/i;
const MAYBE = /break|beat|loop|döngü|808|909/i; // could be drums, a bass or a whole song

/**
 * What plays on a channel, so that a sound is never called by a wrong name: the spectrum alone takes an S for a snare and a
 * low kick for a bass. 'drums'. 'sound': a recording. 'note': an instrument that plays notes. null: not known, the spectrum may tell.
 */
export function soundOn(tracks, trackId) {
  const own = tracks.find((t) => t.id === trackId);
  if (!own || trackId === 'master') return null;
  if (DRUM.test(own.name || '')) return 'drums';
  if (tracks.some((t) => t.id !== trackId && (t.output === trackId || t.sends?.some((send) => send.busId === trackId)))) return null;
  const clips = useArrangementStore.getState().arrangementClips.filter((c) => c.type === 'audio' && (c.mixerChannelId || c.channelId) === trackId);
  const players = useInstrumentsStore.getState().instruments.filter((i) => playsInto(i, trackId));
  const names = [...clips.map((c) => c.name || ''), ...players.map((i) => [i.name, ...(i.pads || []).map((pad) => pad.name)].join(' '))];
  if (!names.length) return null;
  if (names.every((name) => DRUM.test(name))) return 'drums';
  if (names.some((name) => DRUM.test(name) || MAYBE.test(name))) return null;
  // One sample without a name that says otherwise can still be a drum
  if (players.some((i) => i.pads?.length || (i.type === 'sample' && !i.multiSamples?.length))) return null;
  return clips.length ? 'sound' : 'note';
}
