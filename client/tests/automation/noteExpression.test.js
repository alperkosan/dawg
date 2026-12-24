import { describe, it, expect } from 'vitest';
import { noteControls, noteExpression, pressureAt } from '../../src/lib/audio/noteExpression';
import { AutomationLane } from '../../src/features/piano_roll_v7/types/AutomationLane';
import { getAutomationManager } from '../../src/lib/automation/AutomationManager';

const read = (note, extra) => noteExpression({ pitch: 'C4', ...note }, { secondsPerStep: 0.125, duration: 1, ...extra });

describe('note settings', () => {
  it('an untouched setting changes nothing', () => {
    expect(read({ pan: null, modWheel: null, aftertouch: null, releaseVelocity: null })).toEqual({ params: null, duration: 1, releaseVelocity: null });
  });

  it('keeps a setting that is zero', () => {
    expect(read({ modWheel: 0 }).params).toEqual({ modWheel: 0 });
  });

  it('slides to the target after the note, as it is drawn', () => {
    const { params, duration } = read({ slideEnabled: true, slideTargetPitch: 67, slideDuration: 2 });
    expect(params.slide).toEqual({ cents: 700, after: 1, duration: 0.25 });
    expect(duration).toBe(1.25);
  });

  it('does not lengthen a note that slides nowhere', () => {
    expect(read({ slideEnabled: true, slideTargetPitch: 60, slideDuration: 2 })).toEqual({ params: null, duration: 1, releaseVelocity: null });
    expect(read({ slideEnabled: false, slideTargetPitch: 67 }).duration).toBe(1);
  });

  it('takes the pressure of the lane over that of the note', () => {
    expect(read({ aftertouch: 10 }, { aftertouch: 90 }).params.aftertouch).toBe(90);
  });
});

describe('pressure lane', () => {
  it('is read inside the pattern, and says nothing without points', () => {
    const lane = new AutomationLane('aftertouch');
    getAutomationManager().setLanes('p', 'bell', [lane]);
    expect(pressureAt('p', 'bell', 4)).toBeNull();
    lane.addPoint(0, 0);
    lane.addPoint(8, 80);
    expect(pressureAt('p', 'bell', 4)).toBe(40);
  });
});

describe('settings a note can use', () => {
  const uses = (instrument, live) => noteControls(instrument, live);
  it('offers the filter only where there is one', () => {
    expect(uses({ type: 'sample', multiSamples: [{}] })).toEqual({ modWheel: 'filter', aftertouch: 'resonance' });
    expect(uses({ type: 'sample' })).toEqual({});
    expect(uses({ type: 'sample', filterType: 'lowpass', filterCutoff: 20000 })).toEqual({});
    expect(uses({ type: 'sample', filterType: 'lowpass', filterCutoff: 900 })).toEqual({ modWheel: 'filter', aftertouch: 'resonance' });
  });
  it('offers the wheel where the sound is wired to it', () => {
    const route = (source) => ({ preset: { modulation: [{ enabled: true, source, amount: 0.3 }] } });
    expect(uses({ type: 'zenith' }, route('mod_wheel'))).toEqual({ modWheel: 'modWheel' });
    expect(uses({ type: 'zenith' }, route('velocity'))).toEqual({});
  });
});
