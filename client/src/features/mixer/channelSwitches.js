import { bulkSwitch } from '@/lib/ui/bulkSwitch';
import { mixerStep } from '@/store/mixerHistory';
import { useMixerStore } from '@/store/useMixerStore';

/** What the M and the S of a mixer channel do, on its strip and on the stage. The master has no solo. */
export function channelSwitches(id, { isMaster = false } = {}) {
  const store = useMixerStore.getState;
  const only = isMaster ? null : () => store().soloAlone(id);
  return {
    mute: bulkSwitch({
      toggle: () => mixerStep({ what: 'mute', id }, () => store().toggleMute(id)),
      only,
      // Solos alone are no step (see mixerHistory)
      all: () => (store().mutedChannels.size ? mixerStep({ what: 'hearAll' }, () => store().hearAll()) : store().clearSolo()),
    }),
    solo: bulkSwitch({ toggle: () => store().toggleSolo(id), only, all: () => store().clearSolo() }),
  };
}
