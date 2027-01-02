import { v4 as uuidv4 } from 'uuid';
import { Command } from './Command';
import { nextName } from '@/lib/audio/newInstrument';
import { pickPatch } from '@/lib/audio/synth/synthPatch';
import { getAutomationManager } from '@/lib/automation/AutomationManager';
import { copyNotes } from '@/lib/utils/noteClipboard';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import EventBus from '../core/EventBus.js';

/**
 * Every channel once more, right below itself and through the same mixer channel. With `notes` its notes and their
 * controller lanes come along, in every pattern: a second layer that plays the same.
 */
export class CloneChannelsCommand extends Command {
  constructor(ids, { notes = false } = {}) {
    super();
    const { instruments } = useInstrumentsStore.getState(), { patterns } = useArrangementStore.getState();
    const names = instruments.map(({ name }) => name);
    this.clones = ids.flatMap((of) => {
      const source = instruments.find(({ id }) => id === of);
      if (!source) return [];
      const name = nextName(source.name, names);
      names.push(name);
      return [{ of, instrument: { ...source, ...pickPatch(source.type, source), id: `inst-${uuidv4()}`, name } }];
    });
    this.notes = {}; // by pattern, then by the new channel
    if (notes) for (const [patternId, { data }] of Object.entries(patterns)) {
      const copied = this.clones.filter(({ of }) => data?.[of]?.length).map(({ of, instrument }) => [instrument.id, copyNotes(data[of])]);
      if (copied.length) this.notes[patternId] = Object.fromEntries(copied);
    }
    this.lanes = notes;
  }

  get ids() {
    return this.clones.map(({ instrument }) => instrument.id);
  }

  execute() {
    const { mixerTracks } = useMixerStore.getState(), { instruments, channelOrder } = useInstrumentsStore.getState();
    const order = [...channelOrder];
    for (const { of, instrument } of this.clones) order.splice(order.includes(of) ? order.indexOf(of) + 1 : order.length, 0, instrument.id);
    const added = this.clones.map(({ instrument }) => (mixerTracks.some(({ id }) => id === instrument.mixerTrackId) ? instrument : { ...instrument, mixerTrackId: 'master' }));
    this.selected ??= useInstrumentsStore.getState().selectedChannels;

    const { patterns, setPatternData } = useArrangementStore.getState(), lanes = getAutomationManager();
    const held = Object.entries(this.notes).filter(([id]) => patterns[id]);
    if (held.length) setPatternData(Object.fromEntries(held.map(([id, notes]) => [id, { ...patterns[id].data, ...notes }])));
    if (this.lanes) for (const id of Object.keys(patterns)) for (const { of, instrument } of this.clones) lanes.copyLanes(id, of, id, instrument.id);
    useInstrumentsStore.setState({ instruments: [...instruments, ...added], channelOrder: order, selectedChannels: this.ids });
    // A copied row repeats after as many steps
    if (this.lanes) for (const [id, { settings }] of Object.entries(patterns)) {
      const own = this.clones.filter(({ of }) => settings?.cycles?.[of]).map(({ of, instrument }) => [instrument.id, settings.cycles[of]]);
      if (own.length) useArrangementStore.getState().setPatternCycles(id, { ...settings.cycles, ...Object.fromEntries(own) });
    }
    for (const [patternId, channels] of held) for (const [instrumentId, notes] of Object.entries(channels)) EventBus.emit('NOTES_ADDED', { patternId, instrumentId, notes });
    usePlaybackStore.getState().updateLoopLength();
  }

  undo() {
    const { removeInstrument } = useInstrumentsStore.getState(), lanes = getAutomationManager();
    for (const id of this.ids) {
      removeInstrument(id, { keepTrack: true });
      if (this.lanes) for (const patternId of Object.keys(useArrangementStore.getState().patterns)) lanes.clearLanes(patternId, id);
    }
    const { instruments } = useInstrumentsStore.getState();
    useInstrumentsStore.setState({ selectedChannels: this.selected.filter((id) => instruments.some((each) => each.id === id)) });
    usePlaybackStore.getState().updateLoopLength();
  }

  getDescription() {
    return `Duplicate ${this.clones.length} channel(s)`;
  }
}
