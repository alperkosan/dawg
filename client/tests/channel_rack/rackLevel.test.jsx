import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import InstrumentRow from '@/features/channel_rack/InstrumentRow';
import { hasRackLevel, rackGain, rackLevelOf, savedRackLevel } from '@/lib/audio/rackLevel';
import { attachAutomation } from '@/lib/automation/AutomationStage';
import commandManager from '@/lib/commands/CommandManager';
import { setRackLevel } from '@/lib/commands/RackLevelCommand';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { NativeAudioEngineFacade } from '@/lib/core/NativeAudioEngineFacade';
import { projectFingerprint } from '@/lib/project/changeTracker';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useLocaleStore } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';
import { fakeContext } from '../audio/fakeAudio.js';

const instrument = (data) => { const audioContext = fakeContext(1); return attachAutomation({ audioContext, output: audioContext.createGain() }, data); };
const into = (node) => [...node.outputs];

describe('the own volume and pan of a channel', () => {
  it('a channel that was left alone has nothing more in its way than before', () => {
    for (const data of [undefined, {}, { rackVolume: 0, rackPan: 0 }, { rackVolume: NaN, rackPan: 'x' }]) {
      const { automation } = instrument(data);
      expect(automation.own).toBe(null);
      expect(into(automation.panner)).toEqual([automation.output]);
    }
  });

  it('stands behind the lanes, in front of the mute, and is taken on by one drum that is listened to alone', () => {
    const { automation } = instrument({ rackVolume: -6, rackPan: 0.5 });
    const { fader, panner } = automation.own;
    expect([into(automation.panner), into(fader), into(panner)]).toEqual([[fader], [panner], [automation.output]]);
    expect([fader.gain.value, panner.pan.value, panner.channelCount, panner.channelCountMode]).toEqual([10 ** (-6 / 20), 0.5, 2, 'explicit']);
    const echo = automation.echo();
    expect(echo.own.level).toEqual({ volume: -6, pan: 0.5 });
    automation.setOwn({ volume: 0, pan: 0 });
    expect([automation.own.level, echo.own.level]).toEqual([{ volume: 0, pan: 0 }, { volume: 0, pan: 0 }]);
  });

  it('a turn while nothing sounds is over before the next hit: every change has an end', () => {
    const { automation } = instrument({ rackPan: 0.2 });
    const calls = [], { pan } = automation.own.panner;
    for (const name of ['cancelScheduledValues', 'setValueAtTime', 'linearRampToValueAtTime', 'setTargetAtTime', 'exponentialRampToValueAtTime']) pan[name] = (...how) => { calls.push([name, ...how]); };
    automation.setOwn({ volume: 0, pan: -0.4 });
    const now = automation.context.currentTime;
    expect(calls).toEqual([['cancelScheduledValues', now], ['setValueAtTime', 0.2, now], ['linearRampToValueAtTime', -0.4, now + 0.02]]);
  });

  it('is silent at the very bottom, kept within its knob, and saved only where there is one', () => {
    expect([rackGain({ rackVolume: -60 }), rackGain({}), rackLevelOf({ rackVolume: 40, rackPan: -7 })]).toEqual([0, 1, { volume: 6, pan: -1 }]);
    expect([savedRackLevel({ rackVolume: 0, rackPan: 0 }), savedRackLevel({ rackVolume: -3, rackPan: 0 }), hasRackLevel({ rackPan: 0.1 })]).toEqual([{}, { rackVolume: -3 }, true]);
  });

  it('reaches the running instrument, which is told nothing of it', () => {
    const running = Object.assign(instrument({}), { updateParameters: vi.fn() });
    const update = (params) => NativeAudioEngineFacade.prototype.updateInstrumentParameters.call({ instruments: new Map([['i', running]]) }, 'i', params);
    update({ rackVolume: -12 }); update({ rackPan: -0.25 });
    expect(running.automation.own.level).toEqual({ volume: -12, pan: -0.25 });
    expect(running.updateParameters).not.toHaveBeenCalled();
    update({ attack: 3, rackPan: 0 });
    expect(running.updateParameters).toHaveBeenCalledWith({ attack: 3 });
    expect([update(null), update(undefined)]).toEqual([false, false]);
  });
});

describe('in the rack', () => {
  const rack = () => useInstrumentsStore.getState(), levels = () => rack().instruments.map((i) => [i.rackVolume ?? 0, i.rackPan ?? 0]);
  let before, now;
  beforeEach(() => {
    before = [rack(), useMixerStore.getState()]; now = 1_000_000;
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    vi.spyOn(AudioEngineGlobal, 'get').mockReturnValue(null);
    useLocaleStore.setState({ locale: 'en' });
    useInstrumentsStore.setState({ instruments: ['Kick', 'Layer'].map((name) => ({ id: name, name, type: 'sample', mixerTrackId: 'drums' })), channelOrder: ['Kick', 'Layer'], selectedChannels: [] });
    useMixerStore.setState({ mixerTracks: [{ id: 'master', name: 'Master', type: 'master', insertEffects: [], sends: [] }, { id: 'drums', name: 'Drums', type: 'track', volume: -4, pan: 0.2, output: 'master', insertEffects: [], sends: [] }], mutedChannels: new Set(), soloedChannels: new Set() });
    commandManager.clear();
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); commandManager.clear(); useInstrumentsStore.setState(before[0]); useMixerStore.setState(before[1]); });

  it('two channels on one of the mixer each have their own, and the mixer stays where it is', () => {
    const Rows = () => useInstrumentsStore((s) => s.instruments).map((i) => <InstrumentRow key={i.id} instrument={i} />);
    render(<Rows />);
    const knob = (name) => screen.getByRole('slider', { name });
    expect([knob('Kick: volume of the channel, before the mixer').getAttribute('aria-valuenow'), knob('Kick: pan of the channel, before the mixer').getAttribute('aria-valuenow')]).toEqual(['0', '0']);
    act(() => setRackLevel('Kick', 'rackVolume', -9));
    act(() => setRackLevel('Layer', 'rackPan', -0.5));
    expect(levels()).toEqual([[-9, 0], [0, -0.5]]);
    expect(knob('Kick: volume of the channel, before the mixer').getAttribute('aria-valuetext')).toBe('-9.0 dB');
    expect(useMixerStore.getState().mixerTracks[1]).toMatchObject({ volume: -4, pan: 0.2 });
  });

  it('one turn is one step back, however long the button is held', () => {
    fireEvent.pointerDown(window);
    for (const db of [-1, -2, -3]) { setRackLevel('Kick', 'rackVolume', db); now += 5000; }
    fireEvent.pointerUp(window);
    fireEvent.pointerDown(window); setRackLevel('Kick', 'rackVolume', -8); fireEvent.pointerUp(window);
    setRackLevel('Kick', 'rackPan', 0.3); setRackLevel('Kick', 'rackPan', 0.3);
    expect([levels()[0], commandManager.history.length]).toEqual([[-8, 0.3], 3]);
    commandManager.undo(); commandManager.undo(); expect(levels()[0]).toEqual([-3, 0]);
    commandManager.undo(); expect(levels()[0]).toEqual([0, 0]);
    commandManager.redo(); expect(levels()[0]).toEqual([-3, 0]);
  });

  it('is saved and opened again; taken back, the project is as it was', () => {
    const was = projectFingerprint();
    setRackLevel('Kick', 'rackVolume', -5); setRackLevel('Layer', 'rackPan', 0.75);
    expect(projectFingerprint()).not.toBe(was);
    const saved = JSON.parse(JSON.stringify(ProjectSerializer.serializeCurrentState())).instruments;
    commandManager.undo(); commandManager.undo();
    expect(projectFingerprint()).toBe(was);
    expect(JSON.stringify(ProjectSerializer.serializeCurrentState().instruments)).not.toMatch(/rackVolume|rackPan/);
    useInstrumentsStore.setState({ instruments: [], channelOrder: [] });
    ProjectSerializer.deserializeInstruments(saved);
    expect(levels()).toEqual([[-5, 0], [0, 0.75]]);
  });
});
