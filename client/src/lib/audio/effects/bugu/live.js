/** Keeps a Buğu on the song as it is edited: the open pattern or the arrangement, the channel in front of it, its own settings. */
import { calculatePatternLoopLength } from '@/lib/utils/patternUtils';
import { buildLiveConsolidationSnapshot } from '../../ConsolidationService.js';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';

const PATIENCE = 150; // ms: a note being dragged is not a new melody yet

/** What would be heard now if somebody pressed play. */
export function songNow() {
  const { patterns, activePatternId, arrangementClips = [], arrangementTracks = [] } = useArrangementStore.getState();
  const { playbackMode, bpm } = usePlaybackStore.getState();
  let clips;
  if (playbackMode === 'song') {
    const tracks = new Map(arrangementTracks.map((t) => [t.id, t])), solo = arrangementTracks.some((t) => t.solo);
    clips = arrangementClips.filter((c) => { const t = tracks.get(c?.trackId); return c && !c.muted && (!t || (solo ? t.solo : !t.muted)); });
  } else clips = patterns[activePatternId] ? [{ patternId: activePatternId, startTime: 0, duration: calculatePatternLoopLength(patterns[activePatternId]) / 4, loop: true }] : [];
  const { instruments, mixerTracks } = buildLiveConsolidationSnapshot();
  return { clips, patterns, instruments: Object.values(instruments), tracks: Object.values(mixerTracks), bpm: bpm || 120 };
}

export function follow(effect) {
  let timer = null;
  const look = () => { timer = null; effect.hear(songNow()); };
  const later = () => { clearTimeout(timer); timer = setTimeout(look, PATIENCE); };
  const when = (store, pick) => store.subscribe((state, old) => { if (pick(state).some((v, i) => v !== pick(old)[i])) later(); });
  const [trackId, effectId] = effect.at, own = (state) => state.mixerTracks.find((t) => t.id === trackId);
  // Own values that change nothing about the song (distance, level) must not start this again
  const wiped = (state) => own(state)?.insertEffects?.find((fx) => fx.id === effectId)?.settings?.wiped;
  const others = (state) => JSON.stringify(state.mixerTracks.map((t) => [t.id, t.output, t.sends?.map((s) => [s.busId, s.level > 0]), t.id === trackId && t.insertEffects?.map((fx) => fx.id !== effectId && [fx.id, fx.type, fx.bypass, fx.settings])]));
  const stops = [
    when(useArrangementStore, (s) => [s.patterns, s.activePatternId, s.arrangementClips, s.arrangementTracks]),
    when(usePlaybackStore, (s) => [s.playbackMode, s.bpm]),
    when(useInstrumentsStore, (s) => [s.instruments]),
    useMixerStore.subscribe((s, old) => { if (s.mixerTracks !== old.mixerTracks && (wiped(s) !== wiped(old) || others(s) !== others(old))) later(); }),
  ];
  // The measured level belongs to the project, but nobody made it: it goes in without a step to undo
  effect.onFit = (fit) => {
    const { handleMixerEffectChange } = useMixerStore.getState(), settings = own(useMixerStore.getState())?.insertEffects?.find((fx) => fx.id === effectId)?.settings;
    if (settings && JSON.stringify(settings.fit) !== JSON.stringify(fit)) handleMixerEffectChange(trackId, effectId, 'fit', fit);
  };
  look();
  return () => { clearTimeout(timer); stops.forEach((stop) => stop()); effect.onFit = null; };
}

/** A pattern was copied: the bars that were wiped on it are wiped on the copy too, or the song would change by being copied. */
export function wipeLike(from, to) {
  const { mixerTracks, handleMixerEffectChange } = useMixerStore.getState();
  for (const track of mixerTracks) for (const fx of track.insertEffects || []) {
    const bars = fx.type === 'Bugu' && fx.settings?.wiped?.[from];
    if (bars?.length) handleMixerEffectChange(track.id, fx.id, 'wiped', { ...fx.settings.wiped, [to]: [...bars] });
  }
}
