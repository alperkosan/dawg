import { describe, expect, it, vi } from 'vitest';
import { SampleVoice } from '@/lib/audio/instruments/sample/SampleVoice';
import { SingleSampleInstrument } from '@/lib/audio/instruments/sample/SingleSampleInstrument';
import RenderEngine from '@/lib/audio/RenderEngine';
import { AudioClipScheduler } from '@/lib/core/playback/AudioClipScheduler';
import { roundToSample, SampleAccurateTime } from '@/lib/core/utils/SampleAccurateTime';
import { fakeContext, madeOf } from './fakeAudio';

// A half-frame start mixes adjacent samples in Chromium (-3.66 dB at 12 kHz / 44.1 kHz).
// The clock is the output's, even for imported recordings with a different rate.
describe.each([44100, 48000, 96000])('recording starts at %i Hz', (sampleRate) => {
  const buffer = { duration: 1, sampleRate: 32000, numberOfChannels: 1 };
  const when = 5000.75 / sampleRate;
  const expected = 5001 / sampleRate;
  const makeContext = () => Object.assign(fakeContext(), { sampleRate });

  it('uses the nearest frame but keeps transport deadlines floored', () => {
    const context = makeContext();
    expect(roundToSample(context, 5000.25 / sampleRate)).toBe(5000 / sampleRate);
    expect(roundToSample(context, when)).toBe(expected);
    expect(roundToSample(context, expected)).toBe(expected);
    expect(SampleAccurateTime.toSampleAccurate(context, when)).toBe(5000 / sampleRate);
  });

  it('keeps the trim and pitch of both one-shots and multi-sampled notes', async () => {
    const context = makeContext();
    const offset = 0.123456;
    const instrument = new SingleSampleInstrument({ id: 'hit', sampleStart: offset }, context, buffer);
    await instrument.initialize();
    const voice = new SampleVoice(context);
    voice.initialize();
    const start = vi.fn();
    const makeSource = context.createBufferSource;
    context.createBufferSource = () => Object.assign(makeSource(), { start });
    instrument.noteOn(72, 100, when);
    voice.trigger(72, 100, 523, when, { buffer, startAt: offset, pitchShift: 12 }, {});
    expect(start.mock.calls.map(([at, from]) => [at, from])).toEqual([[expected, offset], [expected, offset]]);
    expect(madeOf(context, 'BufferSource').map((source) => source.playbackRate.value)).toEqual([2, 2]);
  });

  it('places a clip on the same frame in the studio and in a file', async () => {
    const context = makeContext();
    context.destination = context.createGain();
    const clip = { id: 'a', type: 'audio', startTime: when * 2, duration: 1, audioBuffer: buffer };
    const scheduler = new AudioClipScheduler({ audioContext: context, bpm: 120 }, { masterGain: context.destination });
    const live = scheduler.scheduleAudioClipAtTime(clip, when);
    expect(live.started).toBe(expected);

    let file;
    vi.stubGlobal('OfflineAudioContext', class {
      async suspend() {}
      resume() {}
      constructor(channels, length) {
        Object.assign(this, makeContext());
        this.destination = this.createGain();
        this.startRendering = async () => {
          [file] = madeOf(this, 'BufferSource');
          return this.createBuffer(channels, length, sampleRate);
        };
      }
    });
    try {
      await new RenderEngine().renderClipsToAudio([clip], { sampleRate, rangeStartBeats: 0, bpm: 120 });
      expect(file.started).toBe(expected);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
