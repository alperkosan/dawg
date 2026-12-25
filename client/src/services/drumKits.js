import { v4 as uuidv4 } from 'uuid';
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

/** Opens a kit: a channel and a mixer track for each drum, all of them through one bus. */
export async function openDrumKit(kit, name = kit.name) {
  const mixer = useMixerStore.getState();
  const bus = mixer.addTrack('bus');
  mixer.setTrackName(bus, name);
  mixer.setTrackColor(bus, kit.color);
  const chokeGroup = `hats-${uuidv4()}`; // two kits in one project keep their own hats

  const tracks = kit.drums.map(({ name: drum, color, recordings, volume, pan = 0, hats }) => {
    const track = freeTrack();
    useInstrumentsStore.getState().handleAddNewInstrument({
      type: 'sample', name: drum, color, mixerTrackId: track, multiSamples: recordings,
      baseNote: 60, pianoRoll: true, oneShot: true, ...(hats && { chokeGroup }),
    });
    mixer.setTrackColor(track, color);
    mixer.handleMixerParamChange(track, 'volume', volume);
    mixer.handleMixerParamChange(track, 'pan', pan);
    mixer.setTrackOutput(track, bus);
    return track;
  });

  const chains = [...kit.drums.map((drum, i) => [tracks[i], drum.effects]), [bus, kit.effects || []]];
  const rounds = Math.max(...chains.map(([, effects]) => effects.length));
  for (let round = 0; round < rounds; round++) {
    if (round) await wait(BETWEEN_EFFECTS_MS);
    chains.forEach(([track, effects]) => {
      if (effects[round]) useMixerStore.getState().handleMixerEffectAdd(track, ...effects[round]);
    });
  }
  return { bus, tracks };
}
