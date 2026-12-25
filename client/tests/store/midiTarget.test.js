import { describe, it, expect, beforeEach } from 'vitest';
import { followTouchedInstrument, useMidiInputStore } from '../../src/store/useMidiInputStore';
import { usePanelsStore } from '../../src/store/usePanelsStore';
import { useInstrumentsStore } from '../../src/store/useInstrumentsStore';

const touched = () => useMidiInputStore.getState().touchedId;

describe('the instrument that keyboards play', () => {
  beforeEach(() => followTouchedInstrument());

  it('is the one in the window that comes to the front', () => {
    const panels = usePanelsStore.getState();
    panels.openPianoRollForInstrument({ id: 'bass', name: 'Bass' });
    panels.handleEditInstrument({ id: 'piano', name: 'Piano' });
    expect(touched()).toBe('piano');
    panels.bringPanelToFront('piano-roll');
    expect(touched()).toBe('bass');
    panels.bringPanelToFront('instrument-editor');
    expect(touched()).toBe('piano');
  });

  it('is the channel selected in the rack', () => {
    useInstrumentsStore.setState({ selectedChannels: [] });
    useInstrumentsStore.setState({ selectedChannels: ['kick'] });
    expect(touched()).toBe('kick');
  });

  it('follows a selection that moves to another channel, but not one that takes in everything', () => {
    useInstrumentsStore.setState({ selectedChannels: ['kick'] });
    useInstrumentsStore.setState({ selectedChannels: ['snare'] });
    expect(touched()).toBe('snare');
    useInstrumentsStore.setState({ selectedChannels: ['kick', 'snare', 'hat'] });
    expect(touched()).toBe('snare');
  });
});
