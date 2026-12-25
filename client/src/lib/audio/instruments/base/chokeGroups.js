/**
 * Channels that silence each other, like the open and the closed hi-hat of one kit.
 *
 * Playback schedules both channels as it goes, an export schedules one whole channel after
 * the other. So a hit looks both ways: it ends what the others are already playing, and it
 * ends itself where another one has already been scheduled.
 */
const groups = new WeakMap(); // AudioContext -> Map(group -> Map(instrument -> hit times))

function members(instrument) {
  const { audioContext: context, data } = instrument;
  if (!data?.chokeGroup) return null;
  if (!groups.has(context)) groups.set(context, new Map());
  const byName = groups.get(context);
  if (!byName.has(data.chokeGroup)) byName.set(data.chokeGroup, new Map());
  return byName.get(data.chokeGroup);
}

/** Announce a hit at `time`. Returns when another channel cuts it off, or null. */
export function chokeOthers(instrument, time) {
  const group = members(instrument);
  if (!group) return null;
  const now = instrument.audioContext.currentTime;
  const own = (group.get(instrument) || []).filter((t) => t > now - 1);
  group.set(instrument, [...own, time]);

  let cutAt = null;
  for (const [other, hits] of group) {
    if (other === instrument) continue;
    other.choke(time);
    for (const t of hits) if (t > time && (cutAt === null || t < cutAt)) cutAt = t;
  }
  return cutAt;
}

/** Hits that were scheduled but will not sound (stop, removal) must not cut anything. */
export function forgetHits(instrument) {
  members(instrument)?.delete(instrument);
}
