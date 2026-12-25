import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EffectService } from '@/lib/services/EffectService';
import { DRUM_KITS } from '@/config/drumKits';
import { openDrumKit } from '@/services/drumKits';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';

beforeEach(() => {
  vi.spyOn(EffectService, 'addEffect').mockImplementation(async (track, type) => `${track}-${type}`);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe.each(DRUM_KITS)('$name', (kit) => {
  it('ships every recording and its preview', () => {
    const urls = [kit.preview, ...kit.drums.flatMap((d) => d.recordings.map((r) => r.url))];
    expect(urls.filter((url) => !fs.existsSync(path.join(path.resolve('public'), url)))).toEqual([]);
  });

  it('has takes for every velocity, all layers without a gap or overlap', () => {
    kit.drums.forEach(({ name, recordings }) => {
      for (let v = 0; v <= 127; v++) {
        const hit = recordings.filter(({ velocityRange: r }) => v >= r.min && v <= r.max);
        expect(new Set(hit.map((r) => r.velocityRange.min)).size, `${name} ${v}`).toBe(1);
        expect(hit.length, `${name} ${v}`).toBeGreaterThan(1);
      }
    });
  });

  it('opens as ready mixed channels on one bus, and two kits keep their own hats', async () => {
    const before = useInstrumentsStore.getState().instruments.length;
    const first = await openDrumKit(kit);
    const second = await openDrumKit(kit);
    const added = useInstrumentsStore.getState().instruments.slice(before);
    expect(added).toHaveLength(kit.drums.length * 2);
    expect(new Set([...first.tracks, ...second.tracks]).size).toBe(added.length);

    const { mixerTracks } = useMixerStore.getState();
    kit.drums.forEach((drum, i) => {
      const inst = added[i];
      const track = mixerTracks.find((t) => t.id === inst.mixerTrackId);
      expect(inst).toMatchObject({ oneShot: true, cutItself: false });
      expect(inst.multiSamples).toHaveLength(drum.recordings.length);
      expect(track).toMatchObject({ output: first.bus, volume: drum.volume, pan: drum.pan ?? 0 });
      expect(track.insertEffects.map((e) => e.type)).toEqual(drum.effects.map(([type]) => type));
      expect(Boolean(inst.chokeGroup)).toBe(Boolean(drum.hats));
    });
    const bus = mixerTracks.find((t) => t.id === first.bus);
    expect(bus.insertEffects.map((e) => e.type)).toEqual((kit.effects || []).map(([type]) => type));
    const groups = added.map((i) => i.chokeGroup).filter(Boolean);
    expect(new Set(groups).size).toBe(2);
  });
});
