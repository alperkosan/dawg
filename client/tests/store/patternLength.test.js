import { beforeEach, describe, expect, it } from 'vitest';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { calculatePatternLoopLength } from '@/lib/utils/patternUtils';

const store = () => useArrangementStore.getState();
const hit = (time) => ({ id: `h${time}`, time, startTime: time, pitch: 'C4', length: 64 - (time % 64), visualLength: 1 });
const note = (time, length) => ({ id: `n${time}`, time, startTime: time, pitch: 50, length, visualLength: length });
const pattern = () => store().patterns.p;
const bars = () => [calculatePatternLoopLength(pattern()) / 16, pattern().settings.length / 16];
const write = (...notes) => store().updatePatternNotes('p', 'kick', notes);
const clip = (id, startTime, duration, more) => ({ id, type: 'pattern', patternId: 'p', trackId: 't', startTime, duration, ...more });
const lengths = () => store().arrangementClips.map((c) => c.duration);

describe('the length of a pattern', () => {
  beforeEach(() => useArrangementStore.setState({
    activePatternId: 'p', patternOrder: ['p'], arrangementClips: [], arrangementTracks: [{ id: 't', name: 'T' }],
    patterns: { p: { id: 'p', name: 'P', data: {}, settings: { length: 16 } } }
  }));

  it('goes up to the bar of its last note, and back when that is taken out', () => {
    write(hit(0));
    expect(bars()).toEqual([1, 1]);
    write(hit(0), hit(70));
    expect(bars()).toEqual([5, 5]);
    write(hit(0));
    expect(bars()).toEqual([1, 1]);
    write();
    expect(bars()).toEqual([1, 1]);
  });

  it('counts a hit as its step, however late or long, and a held note to its end', () => {
    write(hit(15.4));
    expect(bars()).toEqual([1, 1]);
    write(note(12, 8));
    expect(bars()).toEqual([2, 2]);
  });

  it('forgets a length that was set in the rack before', () => {
    useArrangementStore.setState({ patterns: { p: { id: 'p', length: 128, data: { kick: [hit(0)] }, settings: { length: 128 } } } });
    write(hit(0), hit(4));
    expect(bars()).toEqual([1, 1]);
    expect(pattern().length).toBeUndefined();
  });

  it('is left as saved while a project loads', () => {
    useArrangementStore.setState({ patterns: { p: { id: 'p', data: {}, settings: { length: 128 } } } });
    store().updatePatternNotes('p', 'kick', [hit(0)], { loading: true });
    expect(pattern().settings.length).toBe(128);
  });

  it('stays for a song that uses it until its end really moves', () => {
    useArrangementStore.setState({
      patterns: { p: { id: 'p', data: { kick: [hit(0), hit(100)] }, settings: { length: 128 } } },
      arrangementClips: [clip('a', 0, 32)]
    });
    write(hit(0), hit(8), hit(100));
    expect(pattern().settings.length).toBe(128);
    write(hit(0), hit(8));
    expect(pattern().settings.length).toBe(16);
  });

  it('takes the clips along that show it whole, not the cut ones, nor over a neighbour', () => {
    write(hit(0));
    useArrangementStore.setState({ arrangementClips: [clip('whole', 0, 4), clip('cut', 40, 2), clip('left', 60, 4), clip('right', 64, 4)] });
    write(hit(0), hit(20));
    expect(lengths()).toEqual([8, 2, 4, 8]);
    write(hit(0));
    expect(lengths()).toEqual([4, 2, 4, 4]);
  });

  it('follows when a channel is cleared or removed', () => {
    useInstrumentsStore.setState({ instruments: [{ id: 'kick', name: 'Kick' }, { id: 'hat', name: 'Hat' }] });
    write(hit(0));
    store().updatePatternNotes('p', 'hat', [hit(40)]);
    expect(bars()).toEqual([3, 3]);
    store().clearInstrumentPatternData('p', 'hat');
    expect(bars()).toEqual([1, 1]);
    store().updatePatternNotes('p', 'hat', [hit(40)]);
    useInstrumentsStore.getState().removeInstrument('hat');
    expect(bars()).toEqual([1, 1]);
  });
});
