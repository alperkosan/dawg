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
  for (const [note, name] of [[36, 'Kick'], [42, 'Hat'], [46, 'Open Hat']]) DRUM_KITS.forEach((kit) => expect(kit.pads.find((p) => p.note === note)?.name).toBe(name));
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
