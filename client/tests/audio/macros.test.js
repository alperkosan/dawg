import { describe, it, expect } from 'vitest';
import { aimMacro, applyMacros, cleanMacros, macroBase, macroOpen, put, removeSlot } from '@/lib/audio/synth/macros';
import { cleanPatch, patchToEngine, patchToPreset, readPatch } from '@/lib/audio/synth/synthPatch';
import { ZENITH_PRESETS, getZenithPreset, getZenithPresetNames } from '@/lib/audio/synth/zenithPresets';

const patch = () => ({ ...readPatch('zenith', { presetName: 'Crystal FM Keys' }), macros: cleanMacros([]) });
const turn = (p, i, value) => put(p, ['macros', i, 'value'], value);

describe('macros', () => {
  it('moves every dial it holds, by ratio where the dial counts in ratios', () => {
    let p = put(patch(), ['filter', 'cutoff'], 200);
    p = aimMacro(p, 0, 'filter.cutoff', 20000);
    p = aimMacro(p, 0, 'effects.reverb.wet', 0.8);
    const base = p.effects.reverb.wet;
    const half = applyMacros(turn(p, 0, 0.5));
    expect(half.filter.cutoff).toBeCloseTo(2000);
    expect(half.effects.reverb.wet).toBeCloseTo((base + 0.8) / 2);
    expect(applyMacros(p)).toBe(p);
    expect(macroOpen(p, 0).filter.cutoff).toBeCloseTo(20000);
  });

  it('lets go of a dial taken back to where it stands, and keeps two macros on one dial in range', () => {
    let p = aimMacro(patch(), 0, 'filter.cutoff', 9000);
    expect(aimMacro(p, 0, 'filter.cutoff', p.filter.cutoff).macros[0].targets).toEqual([]);
    p = aimMacro(p, 1, 'filter.cutoff', 8000);
    expect(applyMacros(turn(turn(p, 0, 1), 1, 1)).filter.cutoff).toBeCloseTo(9000);
  });

  it('switches a silent layer on, and counts whole octaves', () => {
    let p = put(patch(), ['fm'], { ...patch().fm, enabled: false, depth: 3 });
    expect(macroBase(p, 'fm.depth')).toBe(0);
    p = aimMacro(aimMacro(p, 0, 'fm.depth', 2), 0, 'oscillators.0.octave', 2);
    const half = applyMacros(turn(p, 0, 0.4));
    expect(half.fm).toMatchObject({ enabled: true, depth: 0.8 });
    expect(half.oscillators[0].octave).toBe(1);
  });

  it('keeps hold of the right route when another one is removed', () => {
    const slot = (amount) => ({ enabled: true, source: 'lfo_1', destination: 'filter.cutoff', amount });
    let p = { ...patch(), modSlots: [slot(0.1), slot(0.2), slot(0.3)] };
    p = aimMacro(aimMacro(p, 0, 'modSlots.1.amount', 1), 0, 'modSlots.2.amount', -1);
    expect(removeSlot(p, 1).macros[0].targets).toEqual([{ path: 'modSlots.1.amount', to: -1 }]);
  });

  it('survives saving, reaches the engine already applied, and ignores paths from strangers', () => {
    const p = turn(aimMacro(patch(), 2, 'filter.cutoff', 9000), 2, 1);
    const saved = JSON.parse(JSON.stringify({ presetName: 'Crystal FM Keys', ...p }));
    expect(readPatch('zenith', saved)).toEqual(p);
    expect(patchToPreset('zenith', saved).filter.cutoff).toBeCloseTo(9000);
    expect(patchToPreset('zenith', saved)).not.toHaveProperty('macros');
    expect(patchToEngine('zenith', p, ['macros', 'filter'])).toEqual({ filterSettings: expect.objectContaining({ cutoff: expect.closeTo(9000) }) });

    const bad = readPatch('zenith', cleanPatch('zenith', { ...p, macros: [{ value: 9, targets: [{ path: '__proto__.x', to: 1 }, { path: 'filter.constructor.length', to: 1 }, { path: 'filter.type', to: 1 }] }] }));
    expect(bad.macros[0].value).toBe(1);
    expect(applyMacros(bad)).toMatchObject({ filter: p.filter });
    expect({}.x).toBeUndefined();
  });

  it('gives every factory sound four closed macros that all move something real', () => {
    for (const name of getZenithPresetNames()) {
      const p = readPatch('zenith', { presetName: name });
      expect(p.macros.map((m) => m.value), name).toEqual([0, 0, 0, 0]);
      for (const m of p.macros) {
        expect(m.targets.length, `${name} ${m.name}`).toBeGreaterThan(0);
        for (const t of m.targets) expect(macroBase(p, t.path), `${name} ${t.path}`).not.toBe(undefined);
      }
    }
    expect(getZenithPreset('Glass Tide').modulation).toHaveLength(5);
    expect(ZENITH_PRESETS['Glass Tide'].macros).toBeUndefined();
  });
});
