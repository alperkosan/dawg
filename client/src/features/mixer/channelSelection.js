import { create } from 'zustand';
import { MAX_DB, MIN_DB } from '@/lib/utils/levelScale';
import { gestureNow, mixerStep } from '@/store/mixerHistory';
import { useMixerStore } from '@/store/useMixerStore';

/**
 * Several channels of the mixer chosen at once: a fader or pan of one moves all of them, its M and S switch all of them.
 * The active channel (the one the effects rack shows) is always one of them. The master goes alone.
 */
export const useMixerSelection = create(() => ({ ids: [] }));

const choose = (ids) => useMixerSelection.setState({ ids });
const mixer = () => useMixerStore.getState();

// Another window, an undo or another project went to a channel outside: the choice is over
useMixerStore.subscribe(({ activeChannelId }, before) => {
  const { ids } = useMixerSelection.getState();
  if (activeChannelId !== before.activeChannelId && ids.length && !ids.includes(activeChannelId)) choose([]);
});

/** The chosen channels that exist, or none when it is not more than one. */
export function chosenOf(ids, tracks) {
  const there = ids.filter((id) => tracks.some((track) => track.id === id));
  return there.length > 1 ? there : [];
}

/** Everyone who goes along with this channel, itself included. */
export function groupOf(id) {
  const group = chosenOf(useMixerSelection.getState().ids, mixer().mixerTracks);
  return group.includes(id) ? group : [id];
}

/**
 * A click on a strip. `how`: 'only' this one, 'toggle' it, or the 'range' from the active one; `order`: the strips as they stand.
 */
export function selectChannel(id, how = 'only', order = []) {
  const { activeChannelId, mixerTracks, setActiveChannelId } = mixer();
  const single = (each) => mixerTracks.find((track) => track.id === each)?.type !== 'master';
  const now = chosenOf(useMixerSelection.getState().ids, mixerTracks);
  const from = now.length ? now : [activeChannelId].filter(single);
  let ids = [id], active = id;
  if (single(id) && how === 'toggle' && from.length) {
    ids = from.includes(id) ? from.filter((each) => each !== id) : [...from, id];
    if (!ids.length) ids = [id];
    active = ids.includes(id) ? id : ids.includes(activeChannelId) ? activeChannelId : ids.at(-1);
  }
  if (single(id) && how === 'range' && order.includes(activeChannelId)) {
    const [a, b] = [order.indexOf(activeChannelId), order.indexOf(id)];
    ids = order.slice(Math.min(a, b), Math.max(a, b) + 1).filter(single);
    active = ids.includes(activeChannelId) ? activeChannelId : id;
  }
  choose(ids);
  setActiveChannelId(active);
}

export const selectChannels = (ids) => {
  if (!ids.length) return;
  choose(ids);
  if (!ids.includes(mixer().activeChannelId)) mixer().setActiveChannelId(ids[0]);
};
export const clearSelection = () => choose([]);

// --- Moving together ---

const PAUSE = 500; // ms, as in the history of the mixer
let hold = null; // where everyone stood when the hand took the fader: a level that hit an end finds its way back

/** A fader ('volume', dB) or a pan (-1 to 1) was moved to `value`: the others go the same way by the same amount. One step to undo. */
export function moveTogether(id, what, value) {
  const { mixerTracks, setChannelLevels } = mixer(), group = groupOf(id);
  const at = (each) => mixerTracks.find((track) => track.id === each)?.[what] ?? 0;
  const { press, down } = gestureNow(), now = performance.now();
  const goesOn = hold && hold.id === id && hold.what === what && hold.press === press && (down || now - hold.time < PAUSE)
    && hold.to === at(id) && hold.group === group.join('\n');
  const start = goesOn ? hold.start : new Map(group.map((each) => [each, at(each)]));
  const next = what === 'volume' ? volumes(start, id, value) : pans(start, value - start.get(id));
  hold = { id, what, press, time: now, start, to: next.get(id), group: group.join('\n') };
  mixerStep({ what: what === 'volume' ? 'volumes' : 'pans', id, held: true }, () => setChannelLevels(what, next));
}

/** One that is all the way down is off and stays off. The group stops when the loudest is at the top: the balance holds. */
function volumes(start, id, value) {
  if (start.get(id) <= MIN_DB) return new Map([...start, [id, value]]);
  const on = [...start].filter(([, db]) => db > MIN_DB);
  const by = Math.min(value - start.get(id), MAX_DB - Math.max(...on.map(([, db]) => db)));
  return new Map([...start].map(([each, db]) => [each, db > MIN_DB ? Math.max(MIN_DB, db + by) : db]));
}

const pans = (start, by) => new Map([...start].map(([each, pan]) => [each, Math.max(-1, Math.min(1, pan + by))]));

/** Mutes or solos everyone in the group, or opens them again: all end up like the one that was pressed. */
export function toggleTogether(id, set, toggle) {
  const was = mixer()[set].has(id);
  for (const each of groupOf(id)) if (mixer()[set].has(each) === was) toggle(each);
}
