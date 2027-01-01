import { bulkSwitch } from '@/lib/ui/bulkSwitch';
import { mixerStep } from '@/store/mixerHistory';
import { useMixerStore } from '@/store/useMixerStore';
import { groupOf, toggleTogether } from './channelSelection';

/** The switch of one channel, and of those chosen with it. */
export const toggleMutes = (id) => mixerStep({ what: groupOf(id).length > 1 ? 'mutes' : 'mute', id }, () => toggleTogether(id, 'mutedChannels', useMixerStore.getState().toggleMute));
export const toggleSolos = (id) => toggleTogether(id, 'soloedChannels', useMixerStore.getState().toggleSolo);

/** What the M and the S of a mixer channel do, on its strip and on the stage. The master has no solo. */
export function channelSwitches(id, { isMaster = false } = {}) {
  const store = useMixerStore.getState;
  const only = isMaster ? null : () => store().soloAlone(id);
  return {
    mute: bulkSwitch({
      toggle: () => toggleMutes(id),
      only,
      // Solos alone are no step (see mixerHistory)
      all: () => (store().mutedChannels.size ? mixerStep({ what: 'hearAll' }, () => store().hearAll()) : store().clearSolo()),
    }),
    solo: bulkSwitch({ toggle: () => toggleSolos(id), only, all: () => store().clearSolo() }),
  };
}
