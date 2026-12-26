import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TransportController } from '@/lib/core/TransportController';

/** An engine that rewinds whenever it stops, as the real one does */
const engine = () => {
  const transport = {
    isPlaying: false, isPaused: false, step: 0,
    on: vi.fn(), off: vi.fn(), setLoopEnabled: vi.fn(), setLoopPoints: vi.fn(), setBPM: vi.fn(),
    getCurrentStep: () => transport.step,
    getVisualPosition: () => transport.step,
    setPosition: (step) => { transport.step = step; },
  };
  const playbackFacade = {
    play: async (step) => { transport.step = step; transport.isPlaying = true; transport.isPaused = false; },
    stop: async () => { transport.step = 0; transport.isPlaying = false; transport.isPaused = false; },
    pause: () => { transport.isPlaying = false; transport.isPaused = true; },
    resume: async () => { transport.isPlaying = true; transport.isPaused = false; },
    jumpToStep: (step) => { transport.step = step; },
  };
  return { transport, playbackFacade, audioContext: { state: 'running', currentTime: 0 } };
};

describe('Stop', () => {
  let controller;
  let transport;
  beforeEach(() => {
    const audioEngine = engine();
    transport = audioEngine.transport;
    controller = new TransportController();
    controller.initialize(audioEngine);
  });

  it('goes back to where playing began, and from there to the beginning', async () => {
    controller.jumpToStep(32);
    await controller.play();
    transport.step = 50;
    await controller.stop();
    expect(transport.step).toBe(32);
    await controller.stop();
    expect(transport.step).toBe(0);
  });

  it('plays the same passage again', async () => {
    controller.jumpToStep(32);
    for (let i = 0; i < 2; i++) {
      await controller.play();
      expect(transport.step).toBe(32);
      transport.step = 40;
      await controller.stop();
    }
    expect(transport.step).toBe(32);
  });

  it('returns past a pause to the start, not to where it was paused', async () => {
    controller.jumpToStep(8);
    await controller.play();
    transport.step = 20;
    await controller.pause();
    await controller.resume();
    await controller.pause();
    await controller.stop();
    expect(transport.step).toBe(8);
  });

  it('takes the place the user chose while it was playing', async () => {
    await controller.play();
    controller.jumpToStep(64);
    transport.step = 70;
    await controller.stop();
    expect(transport.step).toBe(64);
  });

  it('starts another song or mode at its beginning', async () => {
    controller.jumpToStep(32);
    await controller.play();
    await controller.stop({ rewind: true });
    expect(transport.step).toBe(0);
  });
});
