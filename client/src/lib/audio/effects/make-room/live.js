/** Keeps a Dalgakıran on the song as it is edited: all of its notes, the channels in it, the faders and what stands in front. */
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { songTempoMap } from '@/lib/automation/songTempoMap';
import { buildLiveConsolidationSnapshot } from '../../ConsolidationService.js';
import { inParts } from '../../padRoutes.js';
import { heardPatterns } from '../../swing.js';
import { connectKeys, mixerTiming } from '../../mixerRoutes.js';

const PATIENCE = 200; // ms: a note being dragged is not a new song yet
const RETRY = 1500; // ms until sounds that are still loading are asked for again

const trackIn = (state, id) => state.mixerTracks.find((t) => t.id === id);
export const effectIn = (state, [trackId, effectId]) => trackIn(state, trackId)?.insertEffects?.find((fx) => fx.id === effectId);

/** The whole song, whatever is open or playing. */
export function wholeSong([trackId, effectId]) {
  const { patterns, activePatternId, arrangementClips = [], arrangementTracks = [] } = useArrangementStore.getState(), muted = new Set(arrangementTracks.filter((t) => t.muted).map((t) => t.id));
  const clips = arrangementClips.filter((clip) => clip && !clip.muted && !muted.has(clip.trackId) && clip.type !== 'automation' && (clip.type === 'audio' || patterns[clip.patternId]));
  const snapshot = buildLiveConsolidationSnapshot(), { mixerTracks } = snapshot, { instruments, patterns: played } = inParts({ instruments: snapshot.instruments, patterns }, (id) => Boolean(mixerTracks[id])), names = new Map(useMixerStore.getState().mixerTracks.map((t) => [t.id, t.name])), chain = mixerTracks[trackId]?.insertEffects || [];
  const tempo = songTempoMap(), soundsOf = ({ frozenSource: from }) => [...(from?.originalClips || []), ...arrangementClips.filter((c) => from?.mutedClipIds?.includes(c.id))];
  const compressor = chain.find((fx) => fx.type === 'Compressor' && !fx.bypass && fx.id !== effectId && fx.settings?.scEnable && fx.settings.scSourceId);
  return {
    clips, patterns: heardPatterns(played, instruments), openId: activePatternId, instruments: Object.values(instruments), tracks: Object.values(mixerTracks).map((t) => ({ ...t, name: names.get(t.id) || t.name })), bpm: usePlaybackStore.getState().bpm || 120,
    tempo: tempo.moves ? tempo : null,
    compressor: compressor ? { id: compressor.id, source: compressor.settings.scSourceId } : null,
    // Its notes have become a recording with this effect in it
    frozen: () => arrangementClips.some((clip) => clip.isFrozen && !clip.muted && soundsOf(clip).some((c) => Object.values(instruments).some((i) => i.mixerTrackId === trackId && played[c.patternId]?.data?.[i.id]?.length))),
  };
}

/** The mixer lets every Dalgakıran hear its kicks, at the sample at which they meet. While the song plays its scheduler does the same. */
export function wire() {
  const engine = AudioEngineGlobal.get(), rate = engine?.audioContext?.sampleRate;
  if (engine?.mixerInserts && rate) connectKeys(engine.mixerInserts, mixerTiming(engine.mixerInserts, rate), rate, engine.instruments);
}

export function follow(effect) {
  let timer = null, tries = 0;
  const { at } = effect, look = () => {
    timer = null;
    wire();
    const song = wholeSong(at);
    effect.hear(song);
    // A project opens before all of its recordings have arrived
    const waiting = song.instruments.some((i) => i.type === 'sample' && !i.audioBuffer && !i.multiSamples?.length);
    if (waiting && tries++ < 20) timer ||= setTimeout(look, RETRY);
  };
  const later = () => { clearTimeout(timer); tries = 0; timer = setTimeout(look, PATIENCE); };
  const when = (store, pick) => store.subscribe((state, old) => { if (pick(state).some((v, i) => v !== pick(old)[i])) later(); });
  // Its own settings must not start this again; that it was switched on or off, and what it listens to, must
  const own = ({ id, type, bypass, settings }) => (id === at[1] ? [id, bypass, settings?.kicks, settings?.flip] : [id, type, bypass, type === 'MakeRoom' ? settings?.kicks : settings]);
  const mixer = (state) => JSON.stringify(state.mixerTracks.map((t) => [t.id, t.name, t.volume, t.pan, t.output, t.insertEffects?.map(own)]));
  let heard = mixer(useMixerStore.getState());
  const stops = [
    when(useArrangementStore, (s) => [s.patterns, s.activePatternId, s.arrangementClips, s.arrangementTracks]),
    when(usePlaybackStore, (s) => [s.bpm]),
    when(useInstrumentsStore, (s) => [s.instruments]),
    useMixerStore.subscribe((s, old) => { if (s.mixerTracks === old.mixerTracks && s.monoChannels === old.monoChannels) return; const now = mixer(s); if (now !== heard || s.monoChannels !== old.monoChannels) { heard = now; later(); } }),
  ];
  // What the solver found belongs to the project, but nobody made it: it goes in without a step to undo
  effect.onFound = (values) => {
    const settings = effectIn(useMixerStore.getState(), at)?.settings;
    if (!settings) return;
    const news = Object.fromEntries(Object.entries(values).filter(([name, value]) => JSON.stringify(settings[name]) !== JSON.stringify(value)));
    if (!Object.keys(news).length) return;
    useMixerStore.getState().handleMixerEffectChange(...at, news);
    if (news.found || news.kicks) wire();
  };
  look();
  return () => { clearTimeout(timer); stops.forEach((stop) => stop()); effect.onFound = null; setTimeout(wire); };
}
