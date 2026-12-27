/** The tempo map of the open song, for everybody outside playback: editing, drawing and measuring in seconds. */
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { automationPlan } from './songAutomation';
import { tempoMapOf } from './tempoMap';

let last = {};

export function mapFor(clips, tracks, bpm) {
  if (last.clips !== clips || last.tracks !== tracks || last.bpm !== bpm) last = { clips, tracks, bpm, map: tempoMapOf(automationPlan(clips, tracks), bpm) };
  return last.map;
}

export function songTempoMap() {
  const { arrangementClips, arrangementTracks } = useArrangementStore.getState();
  return mapFor(arrangementClips, arrangementTracks, usePlaybackStore.getState().bpm || 120);
}

/** The same in a component, which is drawn again when the tempo of the song changes. */
export function useSongTempoMap() {
  const clips = useArrangementStore((s) => s.arrangementClips);
  const tracks = useArrangementStore((s) => s.arrangementTracks);
  const bpm = usePlaybackStore((s) => s.bpm);
  return mapFor(clips, tracks, bpm || 120);
}
