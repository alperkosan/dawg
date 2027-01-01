import { Command } from './Command';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { mixerMoment, rewindMixer } from '@/store/mixerHistory';
import EventBus from '../core/EventBus.js';

const putAt = (list, at, item) => (list.includes(item) ? list : [...list.slice(0, at), item, ...list.slice(at)]);

/** Takes a channel out of the rack, with its notes in every pattern and the mixer channel only it played through. */
export class RemoveChannelCommand extends Command {
  constructor(instrumentId) {
    super();
    this.id = instrumentId;
  }

  execute() {
    const store = useInstrumentsStore.getState(), song = useArrangementStore.getState();
    this.index = store.instruments.findIndex(({ id }) => id === this.id);
    this.instrument = store.instruments[this.index];
    if (!this.instrument) return;
    this.place = store.channelOrder.indexOf(this.id);
    const mix = mixerMoment();
    store.removeInstrument(this.id);
    this.mix = { before: mix, after: mixerMoment() };
    const { patterns, arrangementClips } = useArrangementStore.getState();
    this.patterns = Object.keys(song.patterns).filter((id) => song.patterns[id] !== patterns[id]).map((id) => ({ id, before: song.patterns[id], after: patterns[id] }));
    this.clips = { before: song.arrangementClips, after: arrangementClips };
    usePlaybackStore.getState().updateLoopLength();
  }

  undo() {
    const { instrument, id, index, place } = this;
    if (!instrument) return;
    // First its mixer channel: the sound of the instrument is built into that one
    rewindMixer(this.mix.after, this.mix.before);
    // Without one (deleted in the mixer since) it plays into the master, like every instrument whose channel goes
    const { mixerTracks } = useMixerStore.getState();
    const back = mixerTracks.some((track) => track.id === instrument.mixerTrackId) ? instrument : { ...instrument, mixerTrackId: 'master' };
    useInstrumentsStore.setState(({ instruments, channelOrder }) => ({
      instruments: instruments.some((each) => each.id === id) ? instruments : [...instruments.slice(0, index), back, ...instruments.slice(index)],
      channelOrder: place < 0 ? channelOrder : putAt(channelOrder, place, id),
    }));
    this._notesBack();
    usePlaybackStore.getState().updateLoopLength();
  }

  /**
   * A pattern that is as the deletion left it is again exactly what it was, its length too. Into the others only the notes go
   * back. A clip the deletion made shorter gets its length back unless it was given another one; one that was cut stays cut.
   */
  _notesBack() {
    const store = useArrangementStore, { patterns, arrangementClips: now, _notifyArrangementChanged } = store.getState();
    const exact = {}, merged = {}, spans = {};
    for (const { id, before, after } of this.patterns) {
      if (!patterns[id]) continue;
      if (patterns[id] === after || JSON.stringify(patterns[id]) === JSON.stringify(after)) { exact[id] = before; continue; }
      merged[id] = { ...patterns[id].data, [this.id]: before.data[this.id] };
      if (before.settings?.keepSilence) spans[id] = before.settings.length;
    }
    store.setState({ patterns: { ...patterns, ...exact } });
    store.getState().setPatternData(merged, spans);

    const [was, left, held] = [this.clips.before, this.clips.after, now].map((clips) => new Map(clips.map((clip) => [clip.id, clip])));
    const clips = store.getState().arrangementClips.map((clip) => {
      const before = was.get(clip.id);
      if (!before) return clip; // put there since: it follows its pattern
      const { duration } = held.get(clip.id);
      const wanted = duration === left.get(clip.id)?.duration ? before.duration : duration;
      return clip.duration === wanted ? clip : { ...clip, duration: wanted };
    });
    store.setState({ arrangementClips: clips });
    _notifyArrangementChanged({ type: 'patternLength' });
    for (const { id, before } of this.patterns) if (patterns[id] && before.data[this.id]?.length) EventBus.emit('NOTES_ADDED', { patternId: id, instrumentId: this.id, notes: before.data[this.id] });
  }

  getDescription() {
    return `Remove channel ${this.instrument?.name || this.id}`;
  }
}
