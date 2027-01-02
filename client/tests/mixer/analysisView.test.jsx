import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AnalysisView from '@/features/mixer/analysis/AnalysisView';
import { useAnalysisStore } from '@/features/mixer/analysis/analysisStore';
import { useReferenceStore } from '@/features/mixer/reference/referenceStore';
import { useLocaleStore } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';

// The song and the worker are measured elsewhere; here it is about what the user is told and can do
const asked = [];
vi.mock('@/features/mixer/analysis/analysisStore', async (original) => ({
  ...await original(), measure: vi.fn(), closeAnalysis: vi.fn(), barsOfSong: async () => 40, isOld: () => false,
  ask: async (task, given) => { asked.push([task, given]); return task === 'who' ? [{ id: 'hat', level: -30 }, { id: 'snare', level: -41 }] : { from: 0, step: 1, columns: 1, level: new Float32Array(343) }; },
}));
vi.mock('@/lib/listening/paint', async (original) => ({ ...await original(), paintMap: vi.fn() }));

const buffer = { duration: 60 }, grid = { bpm: 90, start: 0 };
beforeEach(() => {
  asked.length = 0;
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  useLocaleStore.setState({ locale: 'en' });
  useMixerStore.setState({ mixerTracks: [{ id: 'hat', name: 'Hat' }, { id: 'snare', name: 'Snare' }] });
  useReferenceStore.setState({ reference: { name: 'Song', buffer }, busy: null, error: null });
  useAnalysisStore.setState({
    bar: 5, bars: 4, source: 'mix', show: 'difference', busy: null, error: null,
    mine: { grid, bar: 5, bars: 4, buffer, channels: ['hat', 'snare'] }, place: { of: buffer, grid, bar: 4, sure: true },
    result: { gain: 2, late: 0, distance: 2.34, timing: [{ step: 4, late: 12 }, { step: 12, late: 1 }], ranges: [{ kind: 'step', low: 7000, high: 11000, steps: [4, 12], amount: -5.2, by: [{ id: 'hat', level: -30 }] }], notes: [{ step: 18, note: 50, steps: 2, amount: -14, over: null }, { step: 3, note: 62, steps: 1, amount: -12, over: 50 }] },
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const open = async () => { await act(async () => { render(<AnalysisView />); }); };

describe('the Analysis view', () => {
  it('says what differs, on which step as people count, and who is at work there', async () => {
    await open();
    const finding = screen.getByText('5 dB missing').closest('button');
    expect(finding.textContent).toContain('7 kHz - 11 kHz, on step 5, 13');
    expect(finding.textContent).toContain('Hat');
    expect(screen.getByText('step 5 12 ms late')).toBeTruthy();
    expect(screen.getByText('Bar 4 of the reference')).toBeTruthy();
  });
  it('names missing notes, but not overtones of them', async () => {
    await open();
    expect(screen.getByText('D3').textContent).toContain('6.3');
    expect(screen.queryByText(/^D4/)).toBeNull();
  });
  it('shows whose sound a place is when it is chosen, the loudest first', async () => {
    await open();
    await act(async () => { fireEvent.click(screen.getByText('5 dB missing').closest('button')); });
    const [, { from, to, low, high }] = asked.find(([task]) => task === 'who');
    expect(from).toBeCloseTo((4 * 16 + 4) * (15 / 90), 6); expect(to - from).toBeCloseTo(15 / 90, 6);
    expect(low).toBeCloseTo(7000, 0); expect(high).toBeCloseTo(11000, 0);
    expect(screen.getAllByTitle(/Puts a band into the EQ/).map((b) => b.title)).toEqual(['Puts a band into the EQ of Hat at this place', 'Puts a band into the EQ of Snare at this place']);
  });
  it('asks for a reference instead of comparing with nothing', async () => {
    useReferenceStore.setState({ reference: null }); useAnalysisStore.setState({ place: null, result: null, show: 'mine' });
    await open();
    expect(screen.getByText('Choose a reference')).toBeTruthy();
    expect(screen.getByText('Difference').disabled).toBe(true);
  });
  it('speaks Turkish', async () => {
    useLocaleStore.setState({ locale: 'tr' });
    await open();
    expect(screen.getByText('5 dB eksik').closest('button').textContent).toContain('5, 13. adımda');
  });
});
