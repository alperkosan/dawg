import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AudioEngineGlobal } from '../../src/lib/core/AudioEngineGlobal';
import { AudioContextService } from '../../src/lib/services/AudioContextService';
import { MIDIRecorder } from '../../src/lib/midi/MIDIRecorder.js';
import { useArrangementStore } from '../../src/store/useArrangementStore';
import { usePlaybackStore } from '../../src/store/usePlaybackStore';

describe('MIDIRecorder', () => {
  let step, clock, toggle, stop, recorder, before;
  beforeEach(() => {
    before = [AudioEngineGlobal.get(), usePlaybackStore.getState(), useArrangementStore.getState()];
    step = 0;
    toggle = vi.fn(async () => usePlaybackStore.setState({ isPlaying: true }));
    stop = vi.fn(async () => usePlaybackStore.setState({ isPlaying: false }));
    vi.spyOn(AudioContextService, 'getTransportController').mockReturnValue({ stop });
    usePlaybackStore.setState({ isPlaying: false, togglePlayPause: toggle, setLoopEnabled: vi.fn(async () => {}) });
    useArrangementStore.setState({ activePatternId: 'p', patterns: { p: { id: 'p', name: 'P', data: { bell: [] } } } });
    clock = { currentTime: 0 };
    AudioEngineGlobal.set({ audioContext: clock, transport: { bpm: 120, getCurrentStep: () => step }, playbackFacade: { getCurrentPosition: () => step } });
    recorder = new MIDIRecorder(null, null, null, 'bell');
  });
  afterEach(() => {
    recorder.stopLiveNoteUpdateLoop();
    vi.restoreAllMocks();
    AudioEngineGlobal.set(before[0]);
    usePlaybackStore.setState(before[1], true);
    useArrangementStore.setState(before[2], true);
  });
  const notes = () => useArrangementStore.getState().patterns.p.data.bell;

  it('keeps the full length of a note still held when the take ends', async () => {
    await recorder.startRecording();
    step = 4;
    recorder.handleMIDIEvent({ type: 'noteOn', note: 60, velocity: 100, timestamp: 0 });
    step = 12;
    clock.currentTime = 1.5; // 12 steps at 120 BPM
    await recorder.stopRecording();
    expect(notes()).toHaveLength(1);
    expect(notes()[0].length).toBeCloseTo(8);
  });

  it('starts the song and stops it with the take', async () => {
    await recorder.startRecording();
    expect(toggle).toHaveBeenCalledTimes(1);
    await recorder.stopRecording();
    expect(usePlaybackStore.getState().isPlaying).toBe(false);
  });

  it('does not pause a song that already plays', async () => {
    usePlaybackStore.setState({ isPlaying: true });
    await recorder.startRecording();
    expect(toggle).not.toHaveBeenCalled();
  });
});
