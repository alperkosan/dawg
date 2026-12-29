import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioProcessor } from '@/lib/audio/AudioProcessor';
import { AudioExportManager, audioExportManager, getAudioExportManager } from '@/lib/audio/AudioExportManager';
import { RenderEngine } from '@/lib/audio/RenderEngine';
import { checkRenderSize } from '@/lib/audio/audioRenderConfig';
import { writeWavFile } from '@/lib/audio/wavWriter';
import { replaceWorkspace } from '@/lib/project/workspaceLifetime';
import { useArrangementStore } from '@/store/useArrangementStore';

class Sound {
  constructor({ length = 65539, numberOfChannels = 2, sampleRate = 48000 } = {}) {
    Object.assign(this, { length, numberOfChannels, sampleRate, duration: length / sampleRate });
    this.sides = Array.from({ length: numberOfChannels }, (_, c) => Float32Array.from(
      { length }, (__, i) => 1.125 * Math.sin(i * 0.035 + c)
    ));
  }

  getChannelData(c) { return this.sides[c]; }
}

function fileHandle() {
  const blocks = [];
  const scratch = new Set();
  let pending = false;
  const writer = {
    async write(bytes) {
      expect(pending).toBe(false);
      pending = true;
      await Promise.resolve();
      if (blocks.length) scratch.add(bytes.buffer);
      blocks.push(bytes.slice());
      pending = false;
    },
    close: vi.fn(),
    abort: vi.fn(),
  };
  return { name: 'mix.wav', createWritable: vi.fn(async () => writer), writer, blocks, scratch };
}

const read = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(new Uint8Array(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsArrayBuffer(blob);
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('streaming WAV', () => {
  it.each([16, 24, 32])('matches the %i-bit download byte for byte with ADC trimming, tail, gain and fades', async depth => {
    vi.stubGlobal('AudioBuffer', Sound);
    const renderer = new RenderEngine();
    const processor = new AudioProcessor();
    const options = { adcTrimFrames: 11, selectionFrames: 65538, sampleRate: 48000, tailMode: 'leave' };
    const processing = { normalize: true, ceiling: { level: 0.8, truePeak: true }, fadeIn: true, fadeOut: true };
    const make = () => new Sound({ length: 67001 });
    const copied = renderer._finalizeConsolidatedBuffer(make(), options);
    const expected = await processor.audioBufferToWav(await processor.processAudio(copied, processing), depth);

    const raw = make();
    const view = renderer._finalizeConsolidatedBuffer(raw, { ...options, pcmViewOnly: true });
    expect(view.getChannelData(0).buffer).toBe(raw.getChannelData(0).buffer);
    expect(view.getChannelData(1).byteOffset).toBe(11 * Float32Array.BYTES_PER_ELEMENT);
    const audio = await processor.processAudio(view, processing, { takeOwnership: true });
    expect(audio).toBe(view);
    const handle = fileHandle();
    expect(await writeWavFile(handle, audio, depth)).toBe(expected.size);
    expect(handle.writer.close).toHaveBeenCalledOnce();
    expect(handle.scratch.size).toBe(1);
    expect(handle.writer.abort).not.toHaveBeenCalled();
    expect(handle.blocks.map(block => block.length)).toEqual([44, 65536 * depth / 4, (audio.length - 65536) * depth / 4]);
    const bytes = await read(expected);
    const actual = await read(new Blob(handle.blocks));
    expect(actual.length).toBe(bytes.length);
    expect(actual.findIndex((v, i) => bytes[i] !== v)).toBe(-1);
  });

  it('pads odd mono 24-bit data without adding a sample or overstating progress', async () => {
    const audio = new Sound({ numberOfChannels: 1, length: 3 });
    const progress = [];
    const file = fileHandle();
    expect(await writeWavFile(file, audio, 24, v => progress.push(v))).toBe(54);
    const output = await read(new Blob(file.blocks));
    const header = new DataView(output.buffer);
    expect(header.getUint32(4, true)).toBe(46);
    expect(header.getUint32(40, true)).toBe(9);
    expect(output[53]).toBe(0);
    expect(progress.at(-1)).toBe(1);
    expect(output).toEqual(await read(await new AudioProcessor().audioBufferToWav(audio, 24)));
  });

  it('retains truncation for the old synchronous cache while file exports round', async () => {
    const audio = new Sound({ length: 2, numberOfChannels: 1 });
    audio.sides[0].set([0.5, -0.2]);
    const blob = new RenderEngine().audioBufferToWav(audio);
    const bytes = new DataView((await read(blob)).buffer);
    expect(bytes.getInt16(44, true)).toBe(16383);
    expect(bytes.getInt16(46, true)).toBe(-6553);
    const file = fileHandle();
    await writeWavFile(file, audio, 16);
    const exported = new DataView(file.blocks[1].buffer);
    expect(exported.getInt16(0, true)).toBe(16384);
    expect(exported.getInt16(2, true)).toBe(-6554);
  });

  it('never commits a partial file and rejects unsupported headers before opening a sink', async () => {
    const file = fileHandle();
    await expect(writeWavFile(file, new Sound({ length: 1 }), 12)).rejects.toThrow(/bits/);
    await expect(writeWavFile(file, { length: 2 ** 31, numberOfChannels: 2, sampleRate: 48000 }, 32)).rejects.toThrow(/RIFF/);
    expect(file.createWritable).not.toHaveBeenCalled();
    file.writer.write = vi.fn().mockResolvedValueOnce().mockRejectedValueOnce(Error('disk full'));
    await expect(writeWavFile(file, new Sound(), 16)).rejects.toThrow('disk full');
    expect(file.writer.abort).toHaveBeenCalledOnce();
    expect(file.writer.close).not.toHaveBeenCalled();
  });

  it('sends file-only exports directly to the selected sink without allocating a preview or creating a Blob', async () => {
    const before = useArrangementStore.getState();
    const manager = new AudioExportManager();
    const file = fileHandle();
    const mix = new Sound();
    manager.renderSong = vi.fn(async () => mix);
    manager._ceiling = vi.fn(async () => null);
    const copy = vi.spyOn(manager.audioProcessor, '_copyAudioBuffer');
    const encode = vi.spyOn(manager, '_convertToFormat');
    const save = vi.spyOn(manager.fileManager, 'saveAudioFile');
    useArrangementStore.setState({ arrangementClips: [{ type: 'audio' }] });
    try {
      await expect(manager.exportArrangement(null, { wavFileHandle: file, addToProject: true })).rejects.toThrow(/file-only/);
      const result = await manager.exportArrangement(null, { wavFileHandle: file, download: true, quality: { sampleRate: 48000, bitDepth: 24 } });
      expect(manager.renderSong.mock.calls[0][1].pcmViewOnly).toBe(true);
      expect(result).toMatchObject({ streamed: true, filename: 'mix.wav', size: 44 + mix.length * 6, duration: mix.duration });
      expect(result.audioBuffer).toBeUndefined();
      expect(result.blob).toBeUndefined();
      expect(copy).not.toHaveBeenCalled();
      expect(encode).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
      expect(manager.isExporting).toBe(false);
    } finally { useArrangementStore.setState(before, true); }
  });

  it('protects the real singleton lock, rejects inactive IDs and checks workspace lifetime before writing', async () => {
    const manager = getAudioExportManager();
    const before = useArrangementStore.getState();
    const file = fileHandle();
    const render = vi.spyOn(manager, 'renderSong').mockImplementation(async () => {
      replaceWorkspace();
      return new Sound();
    });
    useArrangementStore.setState({ arrangementClips: [{ type: 'audio' }] });
    try {
      const invalid = audioExportManager.exportArrangement('another-workspace', { wavFileHandle: file });
      expect(manager.isExporting).toBe(true);
      await expect(manager.exportArrangement()).rejects.toThrow(/already in progress/);
      await expect(invalid).rejects.toThrow(/no longer active/);
      expect(render).not.toHaveBeenCalled();
      expect(manager.isExporting).toBe(false);
      await expect(manager.exportArrangement(null, { wavFileHandle: file })).rejects.toThrow(/no longer active/);
      expect(render).toHaveBeenCalledOnce();
      expect(file.createWritable).not.toHaveBeenCalled();
    } finally { useArrangementStore.setState(before, true); }
  }, 20000);

  it('suggests only rates that fit the whole duration and falls back to a shorter range when none fit', () => {
    expect(() => checkRenderSize(1500 * 48000, 48000)).toThrow(/44100, 22050 Hz/);
    expect(() => checkRenderSize(2000 * 48000, 48000)).toThrow(/Try 22050 Hz/);
    expect(() => checkRenderSize(4000 * 48000, 48000)).toThrow(/Choose a shorter range/);
  });
});
