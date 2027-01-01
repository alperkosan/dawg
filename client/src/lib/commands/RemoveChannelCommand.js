import { Command } from './Command';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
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
    useInstrumentsStore.setState(({ instruments, channelOrder }) => ({
      instruments: instruments.some((each) => each.id === id) ? instruments : [...instruments.slice(0, index), instrument, ...instruments.slice(index)],
      channelOrder: place < 0 ? channelOrder : putAt(channelOrder, place, id),
    }));
    this._notesBack();
    usePlaybackStore.getState().updateLoopLength();
  }

  /** What was not touched since is again exactly what it was, its length too. Into the rest only the notes go back. */
  _notesBack() {
    const { patterns, arrangementClips, setPatternData, _notifyArrangementChanged } = useArrangementStore.getState();
    const same = this.patterns.filter((pattern) => patterns[pattern.id] === pattern.after), notes = ({ before }) => before.data[this.id];
    if (same.length === this.patterns.length && arrangementClips === this.clips.after) {
      useArrangementStore.setState({ patterns: { ...patterns, ...Object.fromEntries(same.map(({ id, before }) => [id, before])) }, arrangementClips: this.clips.before });
      _notifyArrangementChanged({ type: 'patternLength' });
    } else {
      setPatternData(Object.fromEntries(this.patterns.filter(({ id }) => patterns[id]).map((pattern) => [pattern.id, { ...patterns[pattern.id].data, [this.id]: notes(pattern) }])));
    }
    for (const pattern of this.patterns) if (patterns[pattern.id] && notes(pattern)?.length) EventBus.emit('NOTES_ADDED', { patternId: pattern.id, instrumentId: this.id, notes: notes(pattern) });
  }

  getDescription() {
    return `Remove channel ${this.instrument?.name || this.id}`;
  }
}
