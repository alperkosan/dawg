/** What a new Crate opens with. */
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { FIRST, pick } from './discs.js';
import { playsInto } from '@/lib/audio/padRoutes';

const DRUMS = /kick|snare|drum|davul|hat|crash|ride|\btom|perc|clap|snap|rim|shaker|808|kit\b/i;
/** On a channel of drums the dust stays level. */
export function isDrums(trackId, tracks) {
  const players = useInstrumentsStore.getState().instruments.filter((i) => playsInto(i, trackId));
  return players.length ? players.every((i) => i.pads?.length || DRUMS.test(i.name || '')) : DRUMS.test(tracks.find((t) => t.id === trackId)?.name || '');
}

const dusty = ({ crackle = 0.4, hiss = 0.3, wet = 1 } = {}) => wet > 0 && Math.max(crackle, hiss) > 0.03;
/** Another channel, group or the master on which a Crate already lays dust. */
export const dustElsewhere = (tracks) => tracks.find((track) => (track.insertEffects || []).some((fx) => fx.type === 'Vinyl' && !fx.bypass && dusty(fx.settings))) || null;

/** Dust belongs to the whole song: one that already has some gets no second layer. */
export function startingRecord(trackId, tracks) {
  const other = dustElsewhere(tracks), bare = other ? { off: { dust: true }, spared: other.id } : {};
  return { ...bare, ...pick(bare, FIRST, { drums: isDrums(trackId, tracks) }) };
}
