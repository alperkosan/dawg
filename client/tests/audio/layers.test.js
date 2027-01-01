import { describe, expect, it } from 'vitest';
import { LAYERED_PRESETS } from '@/config/layeredPresets';
import { BACK_GROUPS, BACKS, backId, backOf, fitsWith, recordingById, recordingOf, RECORDINGS } from '@/config/layers';
import { waveOptions } from '@/features/instrument_editor/panel/waves';

describe('what a layered sound is made of', () => {
  it('finds the recording an instrument plays, also when a project carries its own list', () => {
    for (const { id, multiSamples } of RECORDINGS) expect(recordingOf({ multiSamples: multiSamples.slice(-3) })).toBe(id);
    expect(recordingOf({ multiSamples: [{ url: 'blob:x', midiNote: 60 }] })).toBeNull();
    expect(recordingOf({ url: 'kick.wav' })).toBeNull();
    expect(recordingOf(null)).toBeNull();
  });

  it('names every sound behind once, in a group that is on the shelf', () => {
    expect(new Set(BACKS.map(({ id }) => id)).size).toBe(BACKS.length);
    for (const back of BACKS) {
      expect(BACK_GROUPS).toContain(back.group);
      expect(backId(back.sound)).toBe(back.id);
      expect(backOf(back.id)).toBe(back);
      expect(back.name && back.kind && back.color).toBeTruthy();
    }
    expect(BACK_GROUPS.length).toBeLessThanOrEqual(6);
  });

  it('only puts recordings behind that go on while a key is held', () => {
    for (const { sound } of BACKS.filter((back) => back.sound.recording)) {
      expect(recordingById(sound.recording).multiSamples.every((sample) => sample.sustainLoop)).toBe(true);
    }
  });

  it('still knows a recording that is no longer offered, for what was saved with it', () => {
    const before = recordingById('distorted-guitar');
    expect(before.retired).toBe(true);
    expect(recordingOf({ multiSamples: before.multiSamples })).toBe('distorted-guitar');
    const names = RECORDINGS.map(({ name }) => name);
    expect(new Set(names).size).toBe(names.length);
    expect(RECORDINGS.find(({ name }) => name === 'Distorted Guitar').id).toBe('driven-guitar');
    const offered = (current) => waveOptions(current, { recordings: true }).filter(({ label }) => label === 'Distorted Guitar').map(({ value }) => value);
    expect(offered('saw')).toEqual(['rec:driven-guitar']);
    expect(offered('rec:distorted-guitar')).toEqual(['rec:distorted-guitar', 'rec:driven-guitar']);
  });

  it('still knows a sound that left the shelf', () => {
    expect(backOf('nova:Silk Flute Lead')).toMatchObject({ name: 'Silk Flute', group: null, sound: { presetName: 'Silk Flute Lead', voicing: 1 } });
    expect([backOf(null), backOf('rec:gone'), backId(null), backId({})]).toEqual([null, null, null, null]);
  });

  it('no longer offers the first generation, but still knows it in what was saved with it', () => {
    for (const id of ['velvet-rhodes-mk1', 'acoustic-nylon-guitar', 'cinematic-ensemble-strings']) {
      const before = recordingById(id);
      expect(RECORDINGS.some((recording) => recording.id === id)).toBe(false);
      expect(recordingOf({ multiSamples: before.multiSamples })).toBe(id);
      expect(before.multiSamples).toHaveLength(9);
    }
  });

  it('has something ready for every studio recording, about half of it with a recording behind', () => {
    const fronts = new Set(LAYERED_PRESETS.map((preset) => preset.front));
    const alone = ['chamber-strings']; // a whole section already; nothing was designed behind it yet
    expect(RECORDINGS.map(({ id }) => id).filter((id) => !fronts.has(id))).toEqual(alone);
    const recorded = LAYERED_PRESETS.filter(({ patch }) => patch.back.recording).length;
    expect(recorded / LAYERED_PRESETS.length).toBeGreaterThan(0.4);
    for (const key of ['id', 'name', 'color']) expect(new Set(LAYERED_PRESETS.map((preset) => preset[key])).size).toBe(LAYERED_PRESETS.length);
    for (const { front, back, patch, multiSamples } of LAYERED_PRESETS) {
      expect(fitsWith(front)).toContain(back);
      expect(backId(patch.back)).toBe(back);
      expect([recordingOf({ multiSamples }), patch.recording]).toEqual([front, front]);
    }
  });

  it('suggests a few sounds for every recording, never the recording itself', () => {
    for (const id of [...RECORDINGS.map((x) => x.id), null]) {
      const fits = fitsWith(id);
      expect(fits.length).toBeGreaterThan(3);
      expect(fits.length).toBeLessThanOrEqual(6);
      expect(new Set(fits).size).toBe(fits.length);
      expect(fits.every((back) => backOf(back)?.group)).toBe(true);
      expect(fits).not.toContain(`rec:${id}`);
    }
  });
});
