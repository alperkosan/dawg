import { Command } from './Command';
import { RenameChannelCommand } from './RenameChannelCommand';
import { newInstrument } from '@/lib/audio/newInstrument';
import { getProjectBufferManager } from '@/lib/audio/ProjectBufferManager';
import { EngineStateSyncService } from '@/lib/services/EngineStateSyncService';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { rewindMixer } from '@/store/mixerHistory';

/** What belongs to the channel and not to the sound in it. */
const channelOf = ({ id, name, mixerTrackId, isMuted, rackVolume, rackPan, swing, pianoRoll }) => ({
  id, name, mixerTrackId, isMuted, pianoRoll, ...(rackVolume !== undefined && { rackVolume }), ...(rackPan !== undefined && { rackPan }), ...(swing !== undefined && { swing }),
});

let sounds = 0;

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
    this.rename = name && name !== now.name ? new RenameChannelCommand(instrumentId, name) : null;
  }

  execute() {
    if (this.undone && this.mix) rewindMixer(this.mix.before, this.mix.after);
    this._swap();
    this.rename?.execute();
  }

  undo() {
    this.undone = true;
    this.rename?.undo();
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
