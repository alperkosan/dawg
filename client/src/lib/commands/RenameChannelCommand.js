import { Command } from './Command';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';

/**
 * Another name for a channel of the rack. Its mixer channel goes along while it carries the same name, so not one that was
 * named in the mixer, and only if no other channel plays through it.
 */
export class RenameChannelCommand extends Command {
  constructor(instrumentId, name) {
    super();
    const { instruments } = useInstrumentsStore.getState(), instrument = instruments.find(({ id }) => id === instrumentId);
    const track = useMixerStore.getState().mixerTracks.find(({ id }) => id === instrument.mixerTrackId);
    const own = track?.type === 'track' && track.name === instrument.name && !instruments.some((each) => each.id !== instrumentId && each.mixerTrackId === track.id);
    Object.assign(this, { id: instrumentId, to: name, from: instrument.name, track: own ? { id: track.id, from: track.name } : null });
  }

  execute() {
    this._name(this.to, this.to);
  }

  undo() {
    this._name(this.from, this.track?.from);
  }

  _name(name, trackName) {
    useInstrumentsStore.getState().updateInstrument(this.id, { name });
    if (this.track) useMixerStore.getState().setTrackName(this.track.id, trackName);
  }

  getDescription() {
    return `Rename channel to ${this.to}`;
  }
}
