import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MIDIDeviceManager } from '../../src/lib/midi/MIDIDeviceManager.js';
import { MidiLiveInput } from '../../src/lib/midi/MidiLiveInput.js';

const port = (id, type = 'input') => ({ id, name: id, type, state: 'connected', connection: 'closed', onmidimessage: null });

/** A browser with the given MIDI inputs; plug/unplug like a real cable */
const browserWith = (...inputs) => {
  const access = new EventTarget();
  access.inputs = new Map(inputs.map((i) => [i.id, i]));
  access.outputs = new Map();
  const change = (p) => access.dispatchEvent(Object.assign(new Event('statechange'), { port: p }));
  access.plug = (p) => { access.inputs.set(p.id, p); change(p); };
  access.unplug = (p) => { access.inputs.delete(p.id); p.state = 'disconnected'; change(p); };
  navigator.requestMIDIAccess = vi.fn(async () => access);
  return access;
};
const send = (p, ...data) => p.onmidimessage?.({ data, timeStamp: 0 });

describe('MIDI keyboard', () => {
  let through, keys, access, manager, live, target, on, off;
  beforeEach(async () => {
    through = port('Midi Through');
    keys = port('Keystation');
    access = browserWith(through, keys);
    manager = new MIDIDeviceManager();
    target = 'bass';
    on = vi.fn();
    off = vi.fn();
    live = new MidiLiveInput({ manager, getTarget: () => target, noteOn: on, noteOff: off });
    await manager.initialize();
    live.start();
  });

  it('plays every connected keyboard on the chosen instrument', () => {
    send(keys, 0x90, 60, 127);
    send(through, 0x90, 64, 64);
    expect(on.mock.calls).toEqual([['bass', 60, 1], ['bass', 64, 64 / 127]]);
    send(keys, 0x80, 60, 0);
    send(through, 0x90, 64, 0); // note on without velocity is a note off
    expect(off.mock.calls).toEqual([['bass', 60], ['bass', 64]]);
  });

  it('plays a keyboard that is plugged in later', () => {
    const late = port('Launchkey');
    access.plug(late);
    send(late, 0x90, 48, 100);
    expect(on).toHaveBeenCalledWith('bass', 48, 100 / 127);
  });

  it('ends a note on the instrument it started on', () => {
    send(keys, 0x90, 60, 100);
    target = 'lead';
    send(keys, 0x80, 60, 0);
    expect(off).toHaveBeenCalledWith('bass', 60);
  });

  it('holds notes while the sustain pedal is down', () => {
    send(keys, 0xb0, 64, 127);
    send(keys, 0x90, 60, 100);
    send(keys, 0x90, 64, 100);
    send(keys, 0x80, 60, 0);
    expect(off).not.toHaveBeenCalled();
    send(keys, 0xb0, 64, 0);
    expect(off.mock.calls).toEqual([['bass', 60]]); // 64 is still held by the finger
  });

  it('restarts a note that is struck again under the pedal', () => {
    send(keys, 0xb0, 64, 127);
    send(keys, 0x90, 60, 100);
    send(keys, 0x80, 60, 0);
    send(keys, 0x90, 60, 90);
    expect(off).toHaveBeenCalledTimes(1);
    expect(on).toHaveBeenCalledTimes(2);
    send(keys, 0xb0, 64, 0);
    expect(off).toHaveBeenCalledTimes(1); // the finger is still on the key
  });

  it('leaves no note hanging when the cable is pulled or it is switched off', () => {
    send(keys, 0x90, 60, 100);
    access.unplug(keys);
    expect(off).toHaveBeenCalledWith('bass', 60);
    send(through, 0x90, 62, 100);
    live.stop();
    expect(off).toHaveBeenCalledWith('bass', 62);
    send(through, 0x90, 65, 100);
    expect(on).toHaveBeenCalledTimes(2);
  });

  it('asks the browser for access only once', async () => {
    await manager.initialize();
    expect(navigator.requestMIDIAccess).toHaveBeenCalledTimes(1);
  });

  describe('wheel and pressure', () => {
    let express;
    beforeEach(() => { express = live.express = vi.fn(); });

    it('move the notes that sound', () => {
      send(keys, 0x90, 60, 127);
      send(keys, 0xb0, 1, 90);
      send(keys, 0xd0, 50);
      expect(express.mock.calls).toEqual([['bass', { modWheel: 90 }], ['bass', { aftertouch: 50 }]]);
    });

    it('stay where the wheel is for the next note', () => {
      send(keys, 0xb0, 1, 90);
      expect(express).not.toHaveBeenCalled();
      send(keys, 0x90, 60, 127);
      expect(on.mock.calls).toEqual([['bass', 60, 1, { modWheel: 90 }]]);
    });
  });
});
