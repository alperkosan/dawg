import { Command } from './Command';
import { InstrumentService } from '@/lib/services/InstrumentService';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';

/** Opens every muted channel of the rack and ends the solos, as a single undo step. */
export class HearAllChannelsCommand extends Command {
  execute() {
    this.muted = new Set(useInstrumentsStore.getState().instruments.filter((instrument) => instrument.isMuted).map(({ id }) => id));
    this.soloed = useMixerStore.getState().soloedChannels;
    this._mute(false);
    useMixerStore.getState().clearSolo();
  }

  undo() {
    this._mute(true);
    const { mixerTracks, setSolo } = useMixerStore.getState(), exists = new Set(mixerTracks.map(({ id }) => id));
    setSolo([...this.soloed].filter((id) => exists.has(id)));
  }

  _mute(isMuted) {
    useInstrumentsStore.setState(({ instruments }) => ({ instruments: instruments.map((instrument) => (this.muted.has(instrument.id) ? { ...instrument, isMuted } : instrument)) }));
    this.muted.forEach((id) => InstrumentService.setMute(id, isMuted));
  }

  getDescription() {
    return 'Hear all channels';
  }
}
