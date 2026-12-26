/**
 * The part that is repeated, in steps. The one place that decides it: the store shows this range and the
 * engine plays it, so what is drawn and what is heard cannot drift apart.
 */
const STEPS_PER_BEAT = 4;

/** Nothing shorter than one step is repeated. */
export const MIN_LOOP_STEPS = 1;

const range = (start, end) => {
  const from = Math.max(0, start);
  return end > from ? { start: from, end: Math.max(from + MIN_LOOP_STEPS, end) } : null;
};

/** The loop of a pattern is kept with its settings, so it is saved, copied and deleted along with it. */
export function patternLoop(pattern) {
  const loop = pattern?.settings?.loop;
  return Number.isFinite(loop?.start) && Number.isFinite(loop?.end) ? range(loop.start, loop.end) : null;
}

/** Of several loops in the song the one that was touched last is played, or the first. */
export const activeLoopRegion = ({ arrangementLoopRegions: regions = [], activeLoopRegionId } = {}) =>
  regions.find((region) => region.id === activeLoopRegionId) || regions[0] || null;

/**
 * The loop the user has set, or null when the whole pattern or song is repeated.
 * @param mode 'pattern' | 'song'
 * @param state of the arrangement store
 */
export function userLoop(mode, state) {
  if (mode === 'pattern') return patternLoop(state?.patterns?.[state.activePatternId]);
  const region = activeLoopRegion(state);
  return region ? range(region.startTime * STEPS_PER_BEAT, region.endTime * STEPS_PER_BEAT) : null;
}
