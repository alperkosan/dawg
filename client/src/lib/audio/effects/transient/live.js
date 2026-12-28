/** Keeps an insert on the notes as they are edited: the open pattern or the arrangement, and the pads of the kit. */
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { songNow } from '../bugu/live.js';

const PATIENCE = 60; // ms: a note that is dragged arrives in one piece

export function follow(effect, routes = false) {
  let timer = null;
  const look = () => { timer = null; effect.hear(songNow()); }, later = () => { clearTimeout(timer); timer = setTimeout(look, PATIENCE); };
  const when = (store, pick) => store.subscribe((state, old) => { if (pick(state).some((v, i) => v !== pick(old)[i])) later(); });
  const stops = [
    when(useArrangementStore, (s) => [s.patterns, s.activePatternId, s.arrangementClips, s.arrangementTracks]),
    when(usePlaybackStore, (s) => [s.playbackMode]),
    when(useInstrumentsStore, (s) => [s.instruments]),
  ];
  if (routes) {
    const path = (state) => JSON.stringify(state.mixerTracks.map((t) => [t.id, t.output, t.muted, t.sends?.map((s) => [s.busId, s.level > 0])]));
    stops.push(useMixerStore.subscribe((s, old) => {
      if (s.mutedChannels !== old.mutedChannels || (s.mixerTracks !== old.mixerTracks && path(s) !== path(old))) later();
    }));
  }
  look();
  return () => { clearTimeout(timer); stops.forEach((stop) => stop()); };
}
