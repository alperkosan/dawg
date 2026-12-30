import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IdleDetector, idleDetector } from '../../src/lib/utils/IdleDetector.js';
import { IdleOptimizationManager } from '../../src/lib/audio/IdleOptimizationManager.js';
import { setStudioOpening } from '../../src/lib/audio/studioOpening.js';
import { MIDIDeviceManager } from '../../src/lib/midi/MIDIDeviceManager.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => { idleDetector.stop(); vi.useRealTimers(); });

describe('IdleDetector', () => {
  const started = () => {
    const detector = new IdleDetector();
    const idle = vi.fn();
    detector.onIdle(idle);
    detector.start();
    return { detector, idle };
  };

  it('takes the wheel for a sign of life: canvases that scroll themselves send nothing else', () => {
    const { detector, idle } = started();
    for (let s = 0; s < 12; s++) {
      window.dispatchEvent(new Event('wheel'));
      vi.advanceTimersByTime(1000);
    }
    expect(idle).not.toHaveBeenCalled();
    detector.stop();
  });

  it('counts the idle time from the moment nothing keeps it awake any more', () => {
    const { detector, idle } = started();
    let busy = true;
    detector.keepAwake(() => busy);
    vi.advanceTimersByTime(20000);
    expect(idle).not.toHaveBeenCalled();
    busy = false;
    vi.advanceTimersByTime(4000);
    expect(idle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2000);
    expect(idle).toHaveBeenCalledTimes(1);
    detector.stop();
  });

  it('starts a fresh idle time when a long song stops by itself', () => {
    const { detector, idle } = started();
    detector.setPlaying(true);
    vi.advanceTimersByTime(60000);
    detector.setPlaying(false);
    vi.advanceTimersByTime(3000);
    expect(idle).not.toHaveBeenCalled();
    detector.stop();
  });
});

describe('IdleOptimizationManager', () => {
  let level, context, manager;
  beforeEach(() => {
    window.history.pushState({}, '', '/daw');
    level = 0;
    context = {
      state: 'running', currentTime: 0,
      suspend: vi.fn(async () => { context.state = 'suspended'; }),
      resume: vi.fn(async () => { context.state = 'running'; }),
      createAnalyser: () => ({ fftSize: 0, disconnect: vi.fn(), getFloatTimeDomainData: (a) => { a.fill(0); a[7] = level; } })
    };
    manager = new IdleOptimizationManager({ audioContext: context, masterAnalyzer: { connect: vi.fn(), disconnect: vi.fn() } });
    // One detector is shared by the whole app: start each test awake
    Object.assign(idleDetector, { isIdle: false, lastActivityUpdate: 0, lastActivityTime: Date.now() });
    idleDetector.start();
  });
  afterEach(() => manager.dispose());

  it('lets a tail ring out before it suspends the audio', () => {
    level = 0.01;
    vi.advanceTimersByTime(20000);
    expect(context.suspend).not.toHaveBeenCalled();
    level = 0;
    vi.advanceTimersByTime(7000);
    expect(context.suspend).toHaveBeenCalledTimes(1);
  });

  it('still suspends when only inaudible noise is left', () => {
    level = 0.0001; // -80 dB
    vi.advanceTimersByTime(7000);
    expect(context.suspend).toHaveBeenCalledTimes(1);
  });

  it('stays awake while a project is opened, however long that takes', () => {
    setStudioOpening(true);
    vi.advanceTimersByTime(30000);
    expect(context.suspend).not.toHaveBeenCalled();
    setStudioOpening(false);
    vi.advanceTimersByTime(4000); // the effects get to run before it sleeps
    expect(context.suspend).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3000);
    expect(context.suspend).toHaveBeenCalledTimes(1);
  });

  it('lets go of the engine when disposed', () => {
    manager.dispose();
    vi.advanceTimersByTime(7000);
    expect(context.suspend).not.toHaveBeenCalled();
  });

  it('wakes up on a MIDI note, not on MIDI clock', async () => {
    vi.advanceTimersByTime(7000);
    await Promise.resolve();
    const midi = new MIDIDeviceManager();
    midi.handleMIDIMessage({ data: [0xf8], timeStamp: 0 });
    expect(context.resume).not.toHaveBeenCalled();
    midi.handleMIDIMessage({ data: [0x90, 60, 100], timeStamp: 0 });
    expect(context.resume).toHaveBeenCalledTimes(1);
  });
});
