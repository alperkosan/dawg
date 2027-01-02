/** The sound a new Buğu opens with: the one that suits the notes that play into the channel. */
import { patternSteps } from '@/lib/automation/automationValues';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { suits } from './reading.js';
import { notesOf } from './song.js';
import { playsInto } from '@/lib/audio/padRoutes';

export function startingSound(trackId) {
  const { patterns, activePatternId } = useArrangementStore.getState();
  const ids = useInstrumentsStore.getState().instruments.filter((i) => playsInto(i, trackId)).map((i) => i.id);
  const all = [patterns[activePatternId], ...Object.values(patterns)].filter(Boolean), pattern = all.find((p) => notesOf(p, ids).length);
  return suits(pattern ? notesOf(pattern, ids) : [], usePlaybackStore.getState().bpm || 120, pattern ? patternSteps(pattern) / 4 : 16);
}
