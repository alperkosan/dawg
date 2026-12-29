import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EffectService } from '@/lib/services/EffectService';
import { DRUM_KITS, padRecordings } from '@/config/drumKits';
import { FIRST_PAD, PAD_COUNT } from '@/lib/audio/instruments/sample/pads';
import { TypingKeyboard } from '@/lib/midi/typingKeyboard';
import { openDrumKit } from '@/services/drumKits';
import { listPresets, presetPatch } from '@/services/instrumentPresets';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';

beforeEach(() => {
  vi.spyOn(EffectService, 'addEffect').mockImplementation(async (track, type) => `${track}-${type}`);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe.each(DRUM_KITS)('$name', (kit) => {
  it('ships every recording and its preview', () => {
    const files = [kit.preview, ...padRecordings(kit.pads).map((r) => r.url)].map((url) => path.join(path.resolve('public'), url));
    expect(files.filter((file) => !fs.existsSync(file) || !fs.statSync(file).size)).toEqual([]);
  });

  it('has a drum on each pad, with takes for every velocity and no gap or overlap', () => {
    expect(new Set(kit.pads.map((p) => p.note)).size).toBe(kit.pads.length);
    kit.pads.forEach((pad) => {
      expect(pad.note).toBeGreaterThanOrEqual(FIRST_PAD);
      expect(pad.note).toBeLessThan(FIRST_PAD + PAD_COUNT);
      for (let v = 0; v <= 127; v++) {
        const hit = padRecordings([pad]).filter(({ velocityRange: r }) => v >= r.min && v <= r.max);
        expect(new Set(hit.map((r) => r.velocityRange.min)).size, `${pad.name} ${v}`).toBe(1);
        expect(hit.length, `${pad.name} ${v}`).toBeGreaterThan(1);
      }
    });
  });

  it('opens as one channel with its effects, unedited', async () => {
    const before = useInstrumentsStore.getState().instruments.length;
    const inst = await openDrumKit(kit);
    expect(useInstrumentsStore.getState().instruments).toHaveLength(before + 1);
    expect(inst).toMatchObject({ name: kit.name, oneShot: true, cutItself: false, pads: kit.pads });
    const track = useMixerStore.getState().mixerTracks.find((t) => t.id === inst.mixerTrackId);
    expect(track.insertEffects.map((e) => e.type)).toEqual(kit.effects.map(([type]) => type));
    const preset = listPresets('sample', true).factory.find((p) => p.id === inst.presetId);
    expect(presetPatch('sample', preset).pads).toEqual(inst.pads);
  });
});

it('keeps the main drums on the same pads, so a beat fits every kit', () => {
  for (const { id, pads } of DRUM_KITS) {
    const downbeat = { plugg: 'Round 808', 'terror-plugg': 'Shred 808' }[id] ?? 'Kick';
    for (const [note, name] of [[36, downbeat], [42, 'Hat'], [46, 'Open Hat']]) {
      expect(pads.find((p) => p.note === note)?.name).toBe(name);
    }
  }
});

it.each([
  'balkan', 'brush-rap', 'drill', 'phonk', 'cinematic', 'objects',
  'jerk', 'plugg', 'terror-plugg', 'krush-club', 'warehouse-uk', 'bruxaria',
])('%s has a full beat and rotates distinct hits at every dynamic', (id) => {
  const { pads } = DRUM_KITS.find((kit) => kit.id === id);
  const notes = pads.map((pad) => pad.note);
  expect(notes).toEqual(expect.arrayContaining([36, 38, 42, 45, 46]));
  expect(notes.includes(37) || notes.includes(39)).toBe(true);
  for (const pad of pads) {
    const recordings = padRecordings([pad]);
    const layers = new Set(recordings.map((r) => r.velocityRange.min));
    expect(layers.size).toBeGreaterThan(1);
    for (const min of layers) {
      const takes = recordings.filter((r) => r.velocityRange.min === min);
      expect(takes.map((r) => r.roundRobinIndex)).toEqual(takes.map((_, i) => i));
      // FLAC STREAMINFO contains the checksum of the decoded PCM at bytes 26..41.
      const checksums = takes.map(({ url }) => fs.readFileSync(path.join(path.resolve('public'), url)).toString('hex', 26, 42));
      expect(new Set(checksums).size, pad.sound).toBe(takes.length);
    }
  }
});

it('shows kits only to kits', () => {
  expect(listPresets('sample').factory).toEqual([]);
  expect(listPresets('sample', true).factory).toHaveLength(DRUM_KITS.length);
});

describe('typing on a kit', () => {
  const keyboard = (kit) => {
    const played = [];
    const keys = new TypingKeyboard({ getTarget: () => 'x', getSettings: () => ({}), hasPads: () => kit, noteOn: (_, pitch) => played.push(pitch), noteOff() {} });
    return { played, press: (code) => keys.keyDown({ code, preventDefault() {} }) };
  };
  it('plays the pads, four keys to a row', () => {
    const { played, press } = keyboard(true);
    ['KeyZ', 'KeyV', 'KeyA', 'Digit4'].forEach(press);
    expect(played).toEqual([36, 39, 40, 51]);
    expect(press('KeyP')).toBe(true); // a piano key without a pad: silent, but not a shortcut either
    expect(played).toHaveLength(4);
  });
  it('is a piano on everything else', () => {
    const { played, press } = keyboard(false);
    press('KeyZ');
    expect(played).toEqual([60]);
    expect(press('KeyA')).toBe(false);
  });
});
