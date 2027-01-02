import { act, render, renderHook, screen, fireEvent } from '@testing-library/react';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TimeRangeSelector } from '@/components/TimeRangeSelector';
import { firstFreeStart } from '@/features/arrangement_v2/clipPlacement';
import { useClipInteraction } from '@/features/arrangement_v2/hooks/useClipInteraction';
import { renderAudioClip } from '@/features/arrangement_v2/renderers';
import { drawWaveform } from '@/features/arrangement_v2/renderers/waveform';
import { AudioExportManager } from '@/lib/audio/AudioExportManager';
import { cut, withKeys } from '@/lib/audio/keyTracks';
import { songTempoMap } from '@/lib/automation/songTempoMap';
import { TempoMap, tempoTarget } from '@/lib/automation/tempoMap';
import { uiUpdateManager } from '@/lib/core/UIUpdateManager';
import { beatsInSong } from '@/lib/utils/audioDuration';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useArrangementWorkspaceStore } from '@/store/useArrangementWorkspaceStore';
import '@/store/useMixerStore'; // an export asks for it, with every effect window behind it: loaded here it costs no test its time
import { usePlaybackStore } from '@/store/usePlaybackStore';

// Its frame loop would outlive the test page
afterAll(() => uiUpdateManager.stop());

/** From 100 to 200 BPM over the first sixteen beats, evenly for the ear: the seconds between two of them, worked out by hand. */
const seconds = (a, b) => 0.6 * (16 / Math.LN2) * (2 ** (-a / 16) - 2 ** (-b / 16));
const rise = { id: 'rise', type: 'automation', trackId: 'auto', startTime: 0, duration: 16, offset: 0, target: tempoTarget(100), points: [{ time: 0, value: 0.5 }, { time: 16, value: 1 }] };
const voice = { id: 'voice', type: 'audio', trackId: 't', startTime: 4, duration: 8, sampleOffset: 1 };
const clips = () => useArrangementStore.getState().arrangementClips;
const song = (...list) => useArrangementStore.setState({ arrangementTracks: [{ id: 't' }, { id: 'auto' }], arrangementClips: list, selectedClipIds: [], snapEnabled: false, _audioEngine: { transport: { bpm: 100 } } });

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  usePlaybackStore.setState({ bpm: 100 });
  song(rise, voice);
});

describe('a recording that is cut', () => {
  const split = (at) => {
    useArrangementStore.getState().splitArrangementClip('voice', at);
    return clips().filter((c) => c.type === 'audio').sort((a, b) => a.startTime - b.startTime);
  };

  it('goes on where it was, whatever the tempo did until then', () => {
    const [left, right] = split(10);
    expect([left.startTime, left.duration, right.startTime, right.duration]).toEqual([4, 6, 10, 2]);
    expect(left.sampleOffset).toBe(1);
    expect(right.sampleOffset).toBeCloseTo(1 + seconds(4, 10), 4);
  });

  it('counts at the tempo of the project when nothing moves it', () => {
    song(voice);
    expect(split(10)[1].sampleOffset).toBeCloseTo(1 + 6 * 0.6, 10);
    song({ ...rise, muted: true }, voice);
    expect(split(10)[1].sampleOffset).toBeCloseTo(1 + 6 * 0.6, 10);
  });

  it('keeps its place in a part that is rendered by itself', () => {
    const tempo = songTempoMap();
    expect(cut(voice, 10, 20, 100, tempo).sampleOffset).toBeCloseTo(1 + seconds(4, 10), 4);
    expect(cut({ ...voice, playbackRate: 2 }, 10, 20, 100, tempo).sampleOffset).toBeCloseTo(1 + 2 * seconds(4, 10), 3);
    expect(cut(voice, 0, 20, 100, tempo).sampleOffset).toBe(1);
    expect(cut(voice, 10, 20, 100).sampleOffset).toBeCloseTo(1 + 6 * 0.6, 10);
    expect(cut(voice, 10, 20, 100, new TempoMap(100)).sampleOffset).toBeCloseTo(1 + 6 * 0.6, 10);
  });

  it('keeps it also for an effect that only listens to it', () => {
    const mixerTracks = { bass: { id: 'bass', insertEffects: [{ id: 'c', settings: { scSourceId: 'kick' } }] }, kick: { id: 'kick' } };
    const around = [{ ...voice, mixerChannelId: 'kick' }], own = [{ id: 'own', type: 'audio', mixerChannelId: 'bass', startTime: 10, duration: 2 }];
    const heard = (tempo) => withKeys(own, { patterns: {}, instruments: {}, mixerTracks, around, bpm: 100, tempo }).clips.find((c) => c.id === 'key:voice').sampleOffset;
    expect(heard(songTempoMap())).toBeCloseTo(1 + seconds(4, 10), 4);
    expect(heard()).toBeCloseTo(1 + 6 * 0.6, 10);
  });
});

describe('the left edge of a recording', () => {
  /** 10 pixels a beat; from the edge of the clip to another beat. */
  const drag = (to) => {
    const viewport = { scrollX: 0, scrollY: 0, zoomX: 1, zoomY: 1 }, constants = { PIXELS_PER_BEAT: 10, TIMELINE_HEIGHT: 0 }, dimensions = { trackHeight: 100 };
    const { result, unmount } = renderHook(() => useClipInteraction(viewport, useArrangementStore.getState().arrangementTracks, clips(), constants, dimensions, 0, 0));
    const at = (beat) => ({ button: 0, buttons: 1, clientX: beat * 10, clientY: 60, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault() {}, stopPropagation() {}, currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 200 }) } });
    act(() => { result.current.handleMouseDown(at(4)); });
    act(() => { result.current.handleMouseMove(at(to)); });
    act(() => { result.current.handleMouseUp(at(to)); });
    unmount();
    return clips().find((c) => c.id === 'voice');
  };

  it('uncovers a later place of it, and what is left sounds where it did', () => {
    const clip = drag(8);
    expect([clip.startTime, clip.duration]).toEqual([8, 4]);
    expect(clip.sampleOffset).toBeCloseTo(1 + seconds(4, 8), 4);
  });

  it('goes back no further than its first second', () => {
    song(rise, { ...voice, startTime: 4, sampleOffset: seconds(2, 4) });
    const clip = drag(0);
    expect(clip.startTime).toBeCloseTo(2, 3);
    expect(clip.startTime + clip.duration).toBeCloseTo(12, 6);
    expect(clip.sampleOffset).toBeCloseTo(0, 6);
  });

  it('is as it was at one tempo', () => {
    song(voice);
    expect(drag(8).sampleOffset).toBeCloseTo(1 + 4 * 0.6, 10);
    song(voice);
    expect(drag(0)).toMatchObject({ startTime: expect.closeTo(4 - 1 / 0.6, 10), sampleOffset: expect.closeTo(0, 10) });
  });
});

describe('the waveform', () => {
  const RATE = 1000;
  /** Silence but for one loud place, `at` seconds into the recording. */
  const click = (at) => {
    const data = new Float32Array(20 * RATE);
    data.fill(1, Math.round(at * RATE), Math.round(at * RATE) + 5);
    return { numberOfChannels: 1, sampleRate: RATE, getChannelData: () => data };
  };
  const pen = () => {
    const rects = [];
    const ctx = new Proxy({ rects, getTransform: () => ({ a: 1 }), measureText: () => ({ width: 1 }), fillRect: (...r) => rects.push(r) }, { get: (of, key) => (key in of ? of[key] : () => {}), set: () => true });
    return ctx;
  };
  /** The beats of the song at which something loud is drawn, 100 pixels each. */
  const loud = (buffer, tempo, clip) => {
    const ctx = pen();
    renderAudioClip(ctx, buffer, tempo, clip, { x: clip.startTime * 100, y: 0, width: clip.duration * 100, height: 100 }, { track: {}, pixelsPerBeat: 100, visibleWidth: 5000 });
    return ctx.rects.filter(([, , width, height]) => width === 1 && height > 20 && height < 60).map(([x]) => x / 100);
  };

  it('shows every moment at the beat where it is heard', () => {
    for (const beat of [5, 8, 11.5]) {
      const beats = loud(click(1 + seconds(4, beat)), songTempoMap(), voice);
      expect(beats.length).toBeGreaterThan(0);
      for (const at of beats) expect(Math.abs(at - beat)).toBeLessThan(0.03);
    }
  });

  it('takes the tempo of its place where it lies past the curve', () => {
    const [at] = loud(click(1 + 0.3 * 3), songTempoMap(), { ...voice, startTime: 20 });
    expect(Math.abs(at - 23)).toBeLessThan(0.03);
  });

  it('is drawn exactly as before at one tempo, also through the curved way', () => {
    const wave = { numberOfChannels: 1, sampleRate: RATE, getChannelData: () => Float32Array.from({ length: 5000 }, (_, i) => Math.sin(i / 7)) };
    const box = { x: 0, y: 0, width: 300, height: 80, scale: 1, visibleWidth: 300, offset: 0.25 };
    const draw = (more) => { const ctx = pen(); drawWaveform(ctx, wave, { ...box, ...more }); return ctx.rects; };
    const straight = draw({ secondsPerPixel: 0.015625 });
    expect(straight).toHaveLength(300);
    expect(draw({ secondsPerPixel: 1, secondsAt: (pixel) => pixel * 0.015625 })).toEqual(straight);
  });
});

describe('the length of a recording', () => {
  it('is what its seconds fill from where it lies', () => {
    const tempo = songTempoMap();
    expect(beatsInSong(tempo, 4, seconds(4, 9), 99)).toBeCloseTo(5, 3);
    expect(beatsInSong(tempo, 16, 3, 99)).toBeCloseTo(10, 6);
    expect(beatsInSong(tempo, 4, undefined, 16)).toBe(16);
    expect(beatsInSong(new TempoMap(100), 4, 3, 7)).toBe(7);
  });

  it('decides where there is room for it', () => {
    const taken = [{ trackId: 't', startTime: 8, duration: 4 }];
    expect(firstFreeStart(taken, 't', 0, () => 8)).toBe(0);
    expect(firstFreeStart(taken, 't', 0, (start) => (start < 8 ? 9 : 1))).toBe(12);
  });

  it('is that of the song when the song becomes a recording', async () => {
    vi.spyOn(useArrangementWorkspaceStore.getState(), 'getActiveArrangement').mockReturnValue(null);
    const manager = new AudioExportManager(), buffer = { duration: seconds(0, 16) + 0.3 * 4, sampleRate: 44100 };
    manager.renderSong = async () => buffer;
    manager.audioProcessor = { processAudio: async (x) => x };
    manager._convertToFormat = async () => new Blob([]);
    manager._createInstrumentFromExport = vi.fn(async () => 'asset');
    const beats = async () => {
      await manager.exportArrangement(null, { addToProject: true, download: false });
      return manager._createInstrumentFromExport.mock.lastCall[2];
    };
    expect(await beats()).toBeCloseTo(20, 3);
    song(voice);
    expect(await beats()).toBeCloseTo(buffer.duration / 0.6, 10);
  });

  it('of a range of the song follows its tempo, of a range in a pattern it does not', () => {
    const shown = (props) => {
      const { unmount } = render(<TimeRangeSelector startTime={16} endTime={26} {...props} />);
      fireEvent.click(screen.getByTitle('Time (MM:SS.mmm)'));
      const text = screen.getByText(/^Duration/).textContent;
      unmount();
      return text;
    };
    expect(shown({ ofSong: true })).toMatch(/00:0(3\.000|2\.999)/);
    expect(shown({})).toMatch(/00:04\.28/); // without an engine 140 BPM count
  });
});
