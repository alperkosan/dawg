import { Command } from './Command';
import { RenameChannelCommand } from './RenameChannelCommand';
import { ReplaceNotesCommand } from './ReplaceNotesCommand';
import { stepKey } from '@/config/instrumentNames';
import { padAt } from '@/lib/audio/instruments/sample/pads';
import { newInstrument } from '@/lib/audio/newInstrument';
import { getProjectBufferManager } from '@/lib/audio/ProjectBufferManager';
import { EngineStateSyncService } from '@/lib/services/EngineStateSyncService';
import { noteNameToMidi } from '@/utils/noteUtils';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { rewindMixer } from '@/store/mixerHistory';

/** What belongs to the channel and not to the sound in it. */
const channelOf = ({ id, name, mixerTrackId, isMuted, rackVolume, rackPan, swing, pianoRoll }) => ({
  id, name, mixerTrackId, isMuted, pianoRoll, ...(rackVolume !== undefined && { rackVolume }), ...(rackPan !== undefined && { rackPan }), ...(swing !== undefined && { swing }),
});

let sounds = 0;

const keyOf = ({ pitch }) => (typeof pitch === 'string' ? noteNameToMidi(pitch) : pitch);

/**
 * The steps of a channel all play one key. In a drum kit that key can be empty, and the key of a drum is far too low for any
 * other sound: the steps then go to the key the new sound plays steps on. A melody, or a beat with several drums, stays.
 */
function stepsFor(was, next) {
  if (!was.pads === !next.pads) return [];
  const { patterns } = useArrangementStore.getState();
  const inPatterns = Object.entries(patterns).filter(([, { data }]) => data?.[was.id]?.length);
  const keys = new Set(inPatterns.flatMap(([, { data }]) => data[was.id].map(keyOf)));
  if (keys.size !== 1 || (next.pads && padAt(next.pads, [...keys][0]))) return [];
  const pitch = stepKey(next);
  return inPatterns.map(([patternId, { data }]) => new ReplaceNotesCommand(patternId, [{ instrumentId: was.id, notes: data[was.id].map((note) => ({ ...note, pitch })) }], 'Steps on another key'));
}

/**
 * Another sound in a channel. Its notes, its place in the rack, its volume and its mixer channel stay.
 * `mix`: the moments before and after the effects of the sound were put on that mixer channel, if they were.
 */
export class ReplaceSoundCommand extends Command {
  constructor(instrumentId, source, { name, mix = null } = {}) {
    super();
    const now = useInstrumentsStore.getState().instruments.find(({ id }) => id === instrumentId);
    // The window of the instrument starts afresh when `soundNo` changes; a project does not keep it
    Object.assign(this, { id: instrumentId, mix, other: { ...newInstrument(source, now), soundNo: ++sounds } });
    this.steps = stepsFor(now, { ...this.other, name: now.name });
    this.rename = name && name !== now.name ? new RenameChannelCommand(instrumentId, name) : null;
  }

  execute() {
    if (this.undone && this.mix) rewindMixer(this.mix.before, this.mix.after);
    this._swap();
    this.steps.forEach((step) => step.execute());
    this.rename?.execute();
  }

  undo() {
    this.undone = true;
    this.rename?.undo();
    this.steps.forEach((step) => step.undo());
    this._swap();
    if (this.mix) rewindMixer(this.mix.after, this.mix.before);
  }

  /** The one that goes is kept as it is now, with what was turned on it since. */
  _swap() {
    const { instruments } = useInstrumentsStore.getState(), now = instruments.find(({ id }) => id === this.id);
    if (!now) return;
    const { rackVolume, rackPan, swing, ...sound } = this.other; // eslint-disable-line no-unused-vars
    const next = { ...sound, ...channelOf(now) };
    this.other = now;
    if (next.audioBuffer && next.url) getProjectBufferManager().addBuffer(next.url, next.audioBuffer);
    useInstrumentsStore.setState({ instruments: instruments.map((each) => (each === now ? next : each)) });
    void EngineStateSyncService.getInstance().rebuildInstrument(this.id);
  }

  getDescription() {
    return 'Replace sound';
  }
}
