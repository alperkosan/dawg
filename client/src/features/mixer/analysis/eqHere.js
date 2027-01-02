/** From what is seen to what is heard: a band of the channel's own EQ at that place, in its window, ready to be turned. */
import { mixerStep } from '@/store/mixerHistory';
import { useMixerStore } from '@/store/useMixerStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { flatBands, setBands } from '../stage/stageActions';
import { takeHold } from '../stage/mixAnalysis';

const trackOf = (id) => useMixerStore.getState().mixerTracks.find((t) => t.id === id);
const eqOf = (id) => trackOf(id)?.insertEffects?.find((fx) => fx.type === 'MultiBandEQ' && !fx.bypass);

/** As wide as the range that was looked at. */
export const widthOf = (low, high) => { const ratio = high / low; return Math.round(Math.min(8, Math.max(0.4, Math.sqrt(ratio) / (ratio - 1))) * 10) / 10; };

/** @param {number} gain dB on top of what the band has already, 0: the band is only put there */
export function eqHere(trackId, [low, high], gain = 0) {
  const fx = eqOf(trackId), { id, bands } = takeHold(fx?.settings?.bands || flatBands(), Math.sqrt(low * high));
  const next = bands.map((b) => (b.id === id ? { ...b, ...(b.gain ? {} : { q: widthOf(low, high) }), gain: Math.round(Math.max(-12, Math.min(12, (b.gain || 0) + gain)) * 10) / 10 } : b));
  mixerStep({ what: 'eq', id: trackId }, () => setBands(trackId, next));
  const made = eqOf(trackId), track = trackOf(trackId);
  if (made && !usePanelsStore.getState().panels[`effect-${made.id}`]?.isOpen) usePanelsStore.getState().togglePluginPanel(made, track);
  return id;
}
