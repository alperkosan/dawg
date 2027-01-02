import { v4 as uuidv4 } from 'uuid';
import { padRecordings } from '@/config/drumKits';
import commandManager from '@/lib/commands/CommandManager';
import { ReplaceSoundCommand } from '@/lib/commands/ReplaceSoundCommand';
import { workspaceSignal } from '@/lib/project/workspaceLifetime';
import { mixerMoment } from '@/store/mixerHistory';
import { storeManager } from '@/store/StoreManager';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { playsInto } from '@/lib/audio/padRoutes';

/** The mixer turns down a second effect on the same track within a tenth of a second. */
const BETWEEN_EFFECTS_MS = 120;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** A track nobody uses and nobody has worked on, or a new one. */
export function freeTrack() {
  const unused = storeManager.findUnusedMixerTrack();
  return unused && !unused.insertEffects?.length ? unused.id : useMixerStore.getState().addTrack('track');
}

/** One channel whose keys are the drums. */
const kitInstrument = (kit, name) => ({
  type: 'sample', name, color: kit.color, presetId: `factory:${kit.id}`,
  pads: kit.pads, multiSamples: padRecordings(kit.pads), oneShot: true, cutItself: false, pianoRoll: true,
});

/** Opens a kit on a mixer track with the kit's effects. */
export const openDrumKit = (kit, name = kit.name) => openWithEffects(kitInstrument(kit, name), kit.effects);

/** Opens an instrument on a mixer track of its own with effects on it: [[type, settings], ...] */
export async function openWithEffects(instrument, effects) {
  const id = `inst-${uuidv4()}`;
  const track = freeTrack();
  useInstrumentsStore.getState().handleAddNewInstrument({ ...instrument, id, mixerTrackId: track });
  useMixerStore.getState().setTrackColor(track, instrument.color);
  await putEffects(track, effects);
  return useInstrumentsStore.getState().instruments.find((inst) => inst.id === id);
}

async function putEffects(track, effects) {
  for (const [i, effect] of effects.entries()) {
    if (i) await wait(BETWEEN_EFFECTS_MS);
    useMixerStore.getState().handleMixerEffectAdd(track, ...effect);
  }
}

/**
 * Puts what was chosen in the instrument picker into a channel that is there. The effects a kit or a guitar comes with go on
 * the mixer channel only if it is empty and nobody else plays through it. Returns whether the sound got what belongs to it.
 */
export async function replaceSound(instrumentId, chosen, name) {
  const source = chosen.kit ? kitInstrument(chosen.kit, chosen.kit.name) : chosen.rig || chosen;
  const effects = (chosen.kit || chosen).effects || [];
  const { instruments } = useInstrumentsStore.getState(), { mixerTrackId } = instruments.find(({ id }) => id === instrumentId);
  const track = useMixerStore.getState().mixerTracks.find(({ id }) => id === mixerTrackId);
  const free = track?.type === 'track' && !track.insertEffects?.length && !instruments.some((each) => each.id !== instrumentId && playsInto(each, mixerTrackId));
  let mix = null;
  if (effects.length && free) {
    const signal = workspaceSignal(), before = mixerMoment();
    await putEffects(mixerTrackId, effects);
    if (signal.aborted || !useInstrumentsStore.getState().instruments.some(({ id }) => id === instrumentId)) return true;
    mix = { before, after: mixerMoment() };
  }
  commandManager.execute(new ReplaceSoundCommand(instrumentId, source, { name, mix }));
  return free || !effects.length;
}
