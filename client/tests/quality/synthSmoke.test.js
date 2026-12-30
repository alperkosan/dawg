import { describe, expect, it } from 'vitest';
import { factoryInventory, resolveFactory, selectSubjects } from '@/lib/audio/quality/synth/registry';
import { roleFixture, scheduleFixture } from '@/lib/audio/quality/synth/fixtures';
import { measurePCM, smokeFindings } from '@/lib/audio/quality/synth/pcmMetrics';

describe('SQB inventory and fixtures', () => {
  it('enumerates only exact factory sounds and resolves current and legacy patches', () => {
    const all = factoryInventory();
    expect(all.length).toBeGreaterThan(0);
    expect(new Set(all.map((x) => x.factoryId)).size).toBe(all.length);
    expect(selectSubjects({ pilot: true })).toHaveLength(12);
    for (const item of all) {
      expect(resolveFactory(item.engineType, item.presetName, 1).patch.voicing).toBe(1);
      expect(resolveFactory(item.engineType, item.presetName, 0).patch.voicing).toBe(0);
    }
    expect(() => resolveFactory('zenith', '__missing__')).toThrow(/fallback forbidden/);
    expect(() => selectSubjects({ engineType: 'unknown' })).toThrow();
  });

  it('makes finite, stable note schedules and orders note offs before simultaneous ons', () => {
    for (const item of factoryInventory()) {
      const patch = resolveFactory(item.engineType, item.presetName).patch;
      const fixture = roleFixture(item.role, patch.voiceMode);
      const a = scheduleFixture(fixture, 48000);
      expect(a).toEqual(scheduleFixture(fixture, 48000));
      expect(a.events).toHaveLength(fixture.events.length * 2);
      expect(a.events.every((e, i, xs) => i === 0 || e.frame >= xs[i - 1].frame)).toBe(true);
      expect(a.frameCount).toBeGreaterThan(a.endFrame);
      for (let i = 1; i < a.events.length; i++) {
        const [prev, cur] = [a.events[i - 1], a.events[i]];
        if (prev.frame === cur.frame && prev.type === 'on') expect(cur.type).toBe('on');
      }
    }
    const f = roleFixture('lead');
    f.events[0].velocity = 0;
    expect(() => scheduleFixture(f, 48000)).toThrow(/Invalid MIDI/);
  });

  it('preserves MIDI velocity 1 and distinguishes mono fixture from poly', () => {
    const f = roleFixture('keys');
    f.events[0].velocity = 1;
    expect(scheduleFixture(f, 48000).events[0].velocity).toBe(1);
    expect(roleFixture('keys', 'mono').events.length).toBeLessThan(f.events.length);
    expect(roleFixture('keys', 'mono').id).not.toBe(f.id);
  });
});

describe('SQB sample metrics', () => {
  it('measures final sample peak, RMS, crest and stereo cancellation without inventing loudness', () => {
    const x = Float32Array.from([0, 0.5, -0.5, 1.25]);
    const y = x.map((value) => -value);
    const m = measurePCM([x, y], 48000, 0, 3);
    expect(m.samplePeakDbfs).toBeCloseTo(20 * Math.log10(1.25), 6);
    expect(m.atOrOverFullScale).toBe(2);
    expect(m.stereoCorrelation).toBeCloseTo(-1, 6);
    expect(m.musicalRmsDbfs).toBeCloseTo(20 * Math.log10(Math.sqrt(0.5 / 3)), 6);
    expect(smokeFindings(m, [{ stateMatches: true }]).some((f) => f.code === 'FULL_SCALE_RISK')).toBe(true);
  });
  it('fails nonfinite/silent data and incomplete note state', () => {
    const m = measurePCM([Float32Array.from([0, NaN, 0])], 48000, 0, 3);
    expect(m.nonFinite).toBe(1);
    expect(m.samplePeakDbfs).toBeNull();
    expect(smokeFindings(m, []).map((f) => f.code)).toEqual(['NON_FINITE_PCM', 'NOTE_STATE_MISMATCH']);
    const silence = measurePCM([new Float32Array(8)], 48000, 0, 8);
    expect(smokeFindings(silence, [{ stateMatches: true }])[0].code).toBe('SILENT_MUSICAL_REGION');
  });
});
