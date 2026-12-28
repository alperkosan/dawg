import { describe, it, expect, beforeEach } from 'vitest';
import commandManager from '../../src/lib/commands/CommandManager';
import { useArrangementStore } from '../../src/store/useArrangementStore';
import { useInstrumentsStore } from '../../src/store/useInstrumentsStore';
import { useNoteClipboardStore } from '../../src/store/useNoteClipboardStore';
import { copyChannels, cutChannels, pasteChannels, clearChannels } from '../../src/features/channel_rack/channelClipboard';

const note = (id, time, pitch = 'C4', more = {}) => ({ id, time, pitch, velocity: 100, length: 1, ...more });
const notesOf = (patternId, id) => useArrangementStore.getState().patterns[patternId].data[id] || [];
const places = (patternId, id) => notesOf(patternId, id).map((n) => `${n.startTime ?? n.time}:${n.pitch}`);
const go = (patternId) => useArrangementStore.setState({ activePatternId: patternId });

describe('copying whole channels in the channel rack', () => {
  beforeEach(() => {
    commandManager.clear();
    useNoteClipboardStore.setState({ channels: [] });
    useInstrumentsStore.setState({
      instruments: ['kick', 'snare', 'hat', 'bass'].map((id) => ({ id, name: id })),
      channelOrder: ['kick', 'snare', 'hat', 'bass'],
      selectedChannels: []
    });
    useArrangementStore.setState({
      activePatternId: 'a',
      patternOrder: ['a', 'b'],
      patterns: {
        a: { id: 'a', name: 'A', length: 128, data: { kick: [note('k1', 0), note('k2', 100)], snare: [note('s1', 4)], bass: [note('b1', 0, 40)] } },
        b: { id: 'b', name: 'B', length: 64, data: { hat: [note('h1', 2)] } }
      }
    });
  });

  it('puts the channels back on themselves in another pattern', () => {
    expect(copyChannels(['snare', 'kick'])).toBe(2);
    go('b');
    expect(pasteChannels(['kick', 'snare'])).toEqual({ pasted: 2, same: 0 });
    expect(places('b', 'kick')).toEqual(['0:C4', '100:C4']);
    expect(places('b', 'snare')).toEqual(['4:C4']);
    expect(places('b', 'hat')).toEqual(['2:C4']);
  });

  it('gives the pasted notes their own identity', () => {
    copyChannels(['kick']);
    pasteChannels(['snare', 'hat']);
    const ids = ['kick', 'snare', 'hat'].flatMap((id) => notesOf('a', id).map((n) => n.id));
    expect(new Set(ids).size).toBe(6);
  });

  it('puts one copied channel on every selected channel', () => {
    copyChannels(['kick']);
    expect(pasteChannels(['snare', 'hat']).pasted).toBe(2);
    expect(places('a', 'snare')).toEqual(['0:C4', '100:C4']);
    expect(places('a', 'hat')).toEqual(['0:C4', '100:C4']);
  });

  it('matches several channels from top to bottom', () => {
    copyChannels(['snare', 'kick']);
    go('b');
    pasteChannels(['bass', 'hat']);
    expect(places('b', 'hat')).toEqual(['0:C4', '100:C4']);
    expect(places('b', 'bass')).toEqual(['4:C4']);
  });

  it('leaves a channel alone when the one copied for it was empty', () => {
    expect(copyChannels(['kick', 'hat'])).toBe(1);
    go('b');
    expect(pasteChannels(['kick', 'hat']).pasted).toBe(1);
    expect(places('b', 'hat')).toEqual(['2:C4']);
  });

  it('goes back to the channels it came from when nothing is selected', () => {
    copyChannels(['bass']);
    go('b');
    expect(pasteChannels([]).pasted).toBe(1);
    expect(places('b', 'bass')).toEqual(['0:40']);
  });

  it('says so when the notes are already there', () => {
    copyChannels(['kick']);
    expect(pasteChannels(['kick'])).toEqual({ pasted: 0, same: 1 });
    expect(notesOf('a', 'kick').map((n) => n.id)).toEqual(['k1', 'k2']);
  });

  it('keeps the last copy when there is nothing to copy', () => {
    copyChannels(['kick']);
    expect(copyChannels(['hat'])).toBe(0);
    expect(useNoteClipboardStore.getState().channels[0].instrumentId).toBe('kick');
  });

  it('makes the pattern long enough for what is pasted', () => {
    copyChannels(['kick']);
    go('b');
    pasteChannels(['kick']);
    expect(useArrangementStore.getState().patterns.b.settings.length).toBe(112);
    commandManager.undo();
    expect(useArrangementStore.getState().patterns.b.settings.length).toBe(16);
  });

  it('is undone and redone in one step, in the pattern it was done in', () => {
    copyChannels(['kick', 'snare']);
    go('b');
    pasteChannels(['hat', 'bass']);
    go('a');
    commandManager.undo();
    expect(places('b', 'hat')).toEqual(['2:C4']);
    expect(places('b', 'bass')).toEqual([]);
    commandManager.redo();
    expect(places('b', 'hat')).toEqual(['0:C4', '100:C4']);
    expect(places('a', 'kick')).toEqual(['0:C4', '100:C4']);
  });

  it('keeps notes written after it when it is undone', () => {
    copyChannels(['kick']);
    pasteChannels(['hat']);
    useArrangementStore.getState().updatePatternNotes('a', 'hat', [...notesOf('a', 'hat'), note('later', 7)]);
    commandManager.undo();
    expect(notesOf('a', 'hat').map((n) => n.id)).toEqual(['later']);
  });

  it('cuts and clears with one undo step', () => {
    expect(cutChannels(['kick', 'snare'])).toBe(2);
    expect(places('a', 'kick')).toEqual([]);
    commandManager.undo();
    expect(places('a', 'kick')).toEqual(['0:C4', '100:C4']);
    expect(clearChannels(['kick', 'hat'])).toBe(1);
    expect(places('a', 'kick')).toEqual([]);
    expect(places('a', 'snare')).toEqual(['4:C4']);
    commandManager.undo();
    expect(places('a', 'kick')).toEqual(['0:C4', '100:C4']);
    // What was cut is still on the clipboard
    expect(useNoteClipboardStore.getState().channels).toHaveLength(2);
  });

  it('does not change what was copied when the source is edited', () => {
    copyChannels(['kick']);
    useArrangementStore.getState().updatePatternNotes('a', 'kick', []);
    pasteChannels(['kick']);
    expect(places('a', 'kick')).toEqual(['0:C4', '100:C4']);
  });
});

describe('selecting channels in the rack', () => {
  const selected = () => useInstrumentsStore.getState().selectedChannels;
  const select = (...args) => useInstrumentsStore.getState().selectChannel(...args);
  beforeEach(() => useInstrumentsStore.setState({ channelOrder: ['kick', 'snare', 'hat', 'bass'], selectedChannels: [] }));

  it('selects one, adds, and takes a whole range', () => {
    select('snare');
    select('kick');
    expect(selected()).toEqual(['kick']);
    select('bass', 'toggle');
    expect(selected()).toEqual(['kick', 'bass']);
    select('kick', 'toggle');
    expect(selected()).toEqual(['bass']);
    select('snare', 'range');
    expect([...selected()].sort()).toEqual(['bass', 'hat', 'snare']);
  });

  it('lets go of the only selected channel when it is clicked again', () => {
    select('kick');
    select('kick');
    expect(selected()).toEqual([]);
  });
});
