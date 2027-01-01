/** Puts the correction on the master of the open project: one step to take back, and nothing of the user is touched. */
import { pluginRegistry } from '@/config/pluginConfig';
import { EngineStateSyncService } from '@/lib/services/EngineStateSyncService';
import { mixerStep } from '@/store/mixerHistory';
import { storeManager } from '@/store/StoreManager';
import { useMixerStore } from '@/store/useMixerStore';
import { isOurs } from './mixFix';

const master = () => useMixerStore.getState().mixerTracks.find((track) => track.id === 'master');
const clone = (x) => JSON.parse(JSON.stringify(x));

/** The chain as the user made it, and the one that is there */
export const chains = () => { const all = master()?.insertEffects || []; return { own: all.filter((fx) => !isOurs(fx)), all }; };

/** One of our effects: the same one again where it is there already, so that an open window of it stays */
export const makeEffect = (type, role) => ({
  id: chains().all.find((fx) => fx.reference === role)?.id || `master-fx-${Date.now()}-${role}`,
  settings: clone(pluginRegistry[type].defaultSettings),
});

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const isSameChain = (a, b) => a.length === b.length && a.every((fx, i) => fx.id === b[i].id && Boolean(fx.bypass) === Boolean(b[i].bypass) && Object.entries(b[i].settings).every(([key, value]) => same(fx.settings?.[key], value)));

export async function putChain(chain) {
  mixerStep({ what: 'reference', id: 'master' }, () => {
    const was = chains().all, stays = new Map(was.map((fx) => [fx.id, fx])), { handleMixerEffectChange, handleMixerEffectToggle } = useMixerStore.getState();
    useMixerStore.setState(({ mixerTracks }) => ({ mixerTracks: mixerTracks.map((track) => (track.id === 'master' ? { ...track, insertEffects: chain.map((fx) => stays.get(fx.id) || fx) } : track)) }));
    for (const fx of chain) {
      const old = stays.get(fx.id);
      if (!old || !isOurs(fx)) continue;
      if (Boolean(old.bypass) !== Boolean(fx.bypass)) handleMixerEffectToggle('master', fx.id);
      if (!same(old.settings, fx.settings)) handleMixerEffectChange('master', fx.id, fx.settings, null, { clearPreset: true });
    }
    for (const fx of was) if (!chain.some(({ id }) => id === fx.id)) storeManager.togglePanelIfOpen(`effect-${fx.id}`);
  });
  await EngineStateSyncService.getInstance().syncMixerTracks();
}
