import { v4 as uuidv4 } from 'uuid';
import { padRecordings } from '@/config/drumKits';
import { storeManager } from '@/store/StoreManager';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';

/** The mixer turns down a second effect on the same track within a tenth of a second. */
const BETWEEN_EFFECTS_MS = 120;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** A track nobody uses and nobody has worked on, or a new one. */
function freeTrack() {
  const unused = storeManager.findUnusedMixerTrack();
  return unused && !unused.insertEffects?.length ? unused.id : useMixerStore.getState().addTrack('track');
}

/** Opens a kit: one channel whose keys are the drums, on a mixer track with the kit's effects. */
export const openDrumKit = (kit, name = kit.name) => openWithEffects({
  type: 'sample', name, color: kit.color, presetId: `factory:${kit.id}`,
  pads: kit.pads, multiSamples: padRecordings(kit.pads), oneShot: true, cutItself: false, pianoRoll: true,
}, kit.effects);

/** Opens an instrument on a mixer track of its own with effects on it: [[type, settings], ...] */
export async function openWithEffects(instrument, effects) {
  const id = `inst-${uuidv4()}`;
  const track = freeTrack();
  useInstrumentsStore.getState().handleAddNewInstrument({ ...instrument, id, mixerTrackId: track });
  useMixerStore.getState().setTrackColor(track, instrument.color);
  for (const [i, effect] of effects.entries()) {
    if (i) await wait(BETWEEN_EFFECTS_MS);
    useMixerStore.getState().handleMixerEffectAdd(track, ...effect);
  }
  return useInstrumentsStore.getState().instruments.find((inst) => inst.id === id);
}
