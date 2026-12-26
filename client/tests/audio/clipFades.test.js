import { describe, it, expect } from 'vitest';
import { clipLevel, fadeLevel, scheduleFades } from '@/lib/audio/clipFades';
import { AudioClipScheduler } from '@/lib/core/playback/AudioClipScheduler.js';

/** Remembers the ramps and tells the value at any time, as an AudioParam does */
function param() {
  const events = [];
  return {
    events,
    setValueAtTime: (value, time) => events.push({ value, time }),
    linearRampToValueAtTime: (value, time) => events.push({ value, time }),
    at(time) {
      const next = events.findIndex((event) => event.time >= time);
      if (next < 0) return events.at(-1).value;
      if (!next) return events[0].value;
      const [a, b] = [events[next - 1], events[next]];
      return b.time === a.time ? b.value : a.value + ((b.value - a.value) * (time - a.time)) / (b.time - a.time);
    }
  };
}
const clip = { length: 8, fadeIn: 2, fadeOut: 3, gain: 0.5 };

describe('fades of an audio clip', () => {
  it('leave silence and arrive at full softly', () => {
    expect([0, 0.5, 1].map(fadeLevel)).toEqual([0, expect.closeTo(0.5), 1]);
    expect(fadeLevel(0.05)).toBeLessThan(0.01);
    expect(fadeLevel(0.95)).toBeGreaterThan(0.99);
  });

  it('sound as they are drawn, all along the clip', () => {
    const p = param();
    scheduleFades(p, 100, clip);
    for (let at = 0; at <= 8; at += 0.13) expect(p.at(100 + at)).toBeCloseTo(0.5 * clipLevel(at, clip), 2);
    expect(p.at(104)).toBeCloseTo(0.5, 6);
  });

  it('go on where they are when playing starts inside the clip', () => {
    for (const elapsed of [0.7, 4, 6.5]) {
      const p = param();
      scheduleFades(p, 10, { ...clip, elapsed });
      for (let more = 0; elapsed + more <= 8; more += 0.31) expect(p.at(10 + more)).toBeCloseTo(0.5 * clipLevel(elapsed + more, clip), 2);
      expect(p.events.every((event, i) => !i || event.time >= p.events[i - 1].time)).toBe(true);
    }
  });

  it('take at most half the clip each', () => {
    const p = param();
    scheduleFades(p, 0, { length: 4, fadeIn: 9, fadeOut: 9, gain: 1 });
    expect(p.at(2)).toBeCloseTo(1, 6);
    expect(p.at(1)).toBeCloseTo(0.5, 2);
  });

  it('leave a clip without fades alone', () => {
    const p = param();
    scheduleFades(p, 3, { length: 4, fadeIn: 0, fadeOut: 0, gain: 0.8 });
    expect(p.events).toEqual([{ value: 0.8, time: 3 }]);
  });
});

describe('playing a clip', () => {
  const play = (clip, offset) => {
    const gain = param();
    const node = () => ({ connect() {}, disconnect() {}, playbackRate: {}, start() {}, gain });
    const transport = { bpm: 60, audioContext: { currentTime: 0, createBufferSource: node, createGain: node } };
    const scheduler = new AudioClipScheduler(transport, { mixerInserts: new Map([['a', { input: {} }]]) });
    scheduler.scheduleAudioClipAtTime({ id: 'c', duration: 8, mixerChannelId: 'a', audioBuffer: { duration: 60 }, ...clip }, 5, offset);
    return gain;
  };

  it('fades in fully although the beginning of the recording is trimmed away', () => {
    const gain = play({ fadeIn: 2, sampleOffset: 3 }, 3);
    expect(gain.at(5)).toBeLessThan(0.001);
    expect(gain.at(6)).toBeCloseTo(0.5, 2);
    expect(gain.at(7)).toBeCloseTo(1, 3);
  });

  it('is in the middle of its fade when playing starts there, at any speed', () => {
    expect(play({ fadeIn: 2, sampleOffset: 3, playbackRate: 2 }, 3 + 1 * 2).at(5)).toBeCloseTo(0.5, 2);
  });
});
