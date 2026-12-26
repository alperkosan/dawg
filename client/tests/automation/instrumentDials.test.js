import { describe, expect, it, vi } from 'vitest';
import { VASynth } from '@/lib/audio/synth/VASynth';
import { SongMover } from '@/lib/automation/SongMover';
import { automationPlan } from '@/lib/automation/songAutomation';
import { mixOf, movesInEffect, movesInInstrument, targetOf, textAt } from '@/lib/automation/targets';
import { U } from '@/components/plugins/kit/units';

const param = () => ({ setTargetAtTime: vi.fn(), setValueAtTime: vi.fn() });

describe('a dial that the song turns', () => {
  it('moves a sounding Volt voice without starting it again', () => {
    const voice = Object.assign(Object.create(VASynth.prototype), {
      context: { currentTime: 1 }, _drift: 0, _noteCutoff: 1000, isPlaying: true, currentNote: 60,
      oscillatorSettings: [{ level: 0.5, detune: 0, waveform: 'sine' }],
      oscillators: [{ detune: param() }], oscillatorGains: [{ gain: param() }],
      filterSettings: { cutoff: 1000, resonance: 1, keyTracking: 0.5 }, filter: { detune: param(), Q: param() },
      _restart: vi.fn(),
    });
    voice.setOscillator(0, { level: 0.5, detune: 0, waveform: 'sine' });
    voice.setOscillator(0, { level: 0.8 });
    voice.setFilter({ cutoff: 2000 });
    expect(voice.oscillatorGains[0].gain.setTargetAtTime).toHaveBeenCalledTimes(1);
    expect(voice.filter.detune.setTargetAtTime.mock.calls[0][0]).toBeCloseTo(1200); // an octave, whatever the envelope does
    expect(voice._restart).not.toHaveBeenCalled();
    voice.setOscillator(0, { waveform: 'square' });
    expect(voice._restart).toHaveBeenCalledTimes(1);
  });

  it('gives a render a sampler that already stands where the song begins', () => {
    const target = { kind: 'instrument', instrumentId: 'hat', key: 'gain', min: 0, max: 2 };
    const plan = automationPlan([{ type: 'automation', startTime: 4, duration: 4, offset: 0, target, points: [{ time: 0, value: 0 }] }]);
    const hat = { id: 'hat', type: 'sample', gain: 1 };
    expect(SongMover.beginning(hat, plan, 4).gain).toBe(0);
    expect(SongMover.beginning(hat, plan, 0)).toBe(hat);
  });

  it('is kept with its range, its unit and its choices', () => {
    const cutoff = targetOf({ kind: 'instrument', instrumentId: 'x', key: 'filter.cutoff', owner: 'Nova' }, { label: 'Cutoff', min: 20, max: 20000, curve: 'log', unit: U.hz });
    expect(JSON.parse(JSON.stringify(cutoff))).toEqual(cutoff);
    expect(textAt(cutoff, 1)).toBe('20.0 kHz');
    const type = targetOf({ kind: 'effect', key: 'mode' }, { label: 'Type', options: [{ value: 0, label: 'Room' }, { value: 1, label: 'Hall' }] });
    expect(textAt(type, 0.9)).toBe('Hall');
  });

  it('is not offered where the song would shift or the sound would be built again', () => {
    expect(movesInEffect('lookahead')).toBe(false);
    expect(movesInEffect('drive', { workletNode: { parameters: new Map() } })).toBe(false);
    expect(movesInEffect('drive', { workletNode: { parameters: new Map([['drive', {}]]) } })).toBe(true);
    expect(movesInInstrument('effects.reverb.roomType')).toBe(false);
    expect(movesInInstrument('macros.0.value')).toBe(true);
    expect(mixOf({ mix: 100 })).toEqual({ key: 'mix', max: 100 });
    expect(mixOf({ ceiling: 0 })).toBeNull();
  });
});
