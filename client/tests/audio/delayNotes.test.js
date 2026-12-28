import { afterEach, describe, expect, it, vi } from 'vitest';
import { DRUM_KITS } from '@/config/drumKits';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';
import { DelayEffect, readyForRender } from '@/lib/audio/effects/delay/DelayEffect';
import { cleanOnly, hitsOf, notesIn, phraseEnds, turnsOf } from '@/lib/audio/effects/delay/notes';
import { setRenderPosition } from '@/lib/audio/effects/songTempo';
import { TempoMap } from '@/lib/automation/tempoMap';
import { copyNotes } from '@/lib/utils/noteClipboard';
import { fakeContext } from './fakeAudio';

const hit = (id, time, pitch = 38) => ({ id, time, pitch, length: 1 });
const kit = { id: 'k', mixerTrackId: 't', pads: DRUM_KITS[0].pads };
const pattern = { id: 'p', length: 16, data: { k: [hit('a', 0, 36), hit('b', 4), hit('c', 4, 42), hit(null, 6), hit('d', 12)] } };
const song = (more = {}) => ({
  clips: [{ patternId: 'p', duration: 4 }], patterns: { p: pattern }, instruments: [kit],
  tracks: [{ id: 't', output: 'g' }, { id: 'g', sends: [{ level: 1, busId: 'aux' }] }, { id: 'aux' }], ...more,
});
const pick = (...ids) => ({ notes: ids.map((noteId) => ({ patternId: 'p', instrumentId: 'k', noteId })) });
const snare = 'k|boom-bap/Snare_mix';
const on = (beat) => ({ beat, open: true }), off = (beat) => ({ beat, open: false });

describe('chosen echoes', () => {
  it('keeps only stable keys, once, even when clips repeat or notes move', () => {
    expect(cleanOnly({ notes: [null, 3, {}, ...pick('a', 'a', '', null).notes] })).toEqual(pick('a'));
    expect([{}, 1, null, { notes: {} }, pick(undefined)].map(cleanOnly)).toEqual([null, null, null, null, null]);
    const moved = { ...pattern, data: { k: [hit('b', 2), ...copyNotes([hit('b', 4)])] } };
    const s = song({ patterns: { p: moved, q: pattern }, clips: [{ patternId: 'p', duration: 8 }, { patternId: 'q', startTime: 8 }] });
    expect(turnsOf(s, pick('b'), 't')).toEqual([on(0.5), off(1), on(4.5), off(5)]);
    expect(turnsOf(song({ clips: [{ patternId: 'p', startTime: 3, patternOffset: 4, duration: 2 }] }), pick('b'), 't')).toEqual([on(3), off(3.5)]);
  });

  it.each(['t', 'g', 'aux'])('finds all snares on %s, opens on a shared hit and closes on an anonymous one', (id) => {
    const s = song();
    expect(hitsOf(s, id, snare)).toEqual(pick('b', 'd'));
    expect(turnsOf(s, pick('b', 'd', 'deleted'), id)).toEqual([off(0), on(1), off(1.5), on(3)]);
    expect(turnsOf(s, pick('deleted'), id)).toBeNull();
    expect(turnsOf(song({ clips: [{ type: 'audio', mixerChannelId: 't' }] }), pick('a'), id)).toBeNull();
    expect(turnsOf(song({ clips: [{ patternId: 'p', muted: true }] }), pick('a'), id)).toBeNull();
  });

  it('keeps humanized hits in one gate fade together, without merging later notes', () => {
    const k = [hit('early', 3.99, 42), hit('snare', 4), hit('late', 4.02, 42), hit('next', 4.04, 42)];
    const s = song({ bpm: 120, patterns: { p: { ...pattern, data: { k } } } });
    expect(notesIn(s, 't').map((x) => x.onset)).toEqual([3.99 / 4, 3.99 / 4, 3.99 / 4, 1.01]);
    expect(turnsOf(s, pick('snare'), 't')).toEqual([on(3.99 / 4), off(1.01)]);
    expect(turnsOf({ ...s, tempo: new TempoMap(60) }, pick('snare'), 't')).toEqual([on(3.99 / 4), off(4.02 / 4)]);
  });

  it('never transfers a pick to a different player or a copy of the pattern', () => {
    const s = song({ instruments: [kit, { ...kit, id: 'b' }], patterns: { p: { ...pattern, data: { ...pattern.data, b: [hit('b', 10)] } }, q: pattern },
      clips: [{ patternId: 'q', duration: 4 }, { patternId: 'p', startTime: 4, duration: 4 }] });
    expect(turnsOf(s, pick('b', 'd'), 't')).toEqual([off(0), on(5), off(5.5), on(7)]);
    expect(turnsOf({ ...s, clips: s.clips.slice(0, 1) }, pick('b'), 't')).toEqual([off(0)]);
    expect(notesIn(song({ tracks: [{ id: 't', sends: [{ busId: 'aux', level: 0 }] }] }), 'aux')).toEqual([]);
  });

  it('picks the last chord of each phrase and leaves muted notes out', () => {
    const k = [hit('a', 0), hit('b', 4), hit('c', 16), hit('d', 20), hit('e', 20, 62), { ...hit('f', 24), isMuted: true }];
    const s = song({ clips: [{ patternId: 'p', duration: 8 }], instruments: [{ ...kit, pads: null }], patterns: { p: { length: 32, data: { k } } } });
    expect(phraseEnds(s, 't')).toEqual(pick('b', 'd', 'e'));
    expect(phraseEnds(s, 'empty')).toBeNull();
  });
});

describe('Delay in a file', () => {
  afterEach(() => vi.unstubAllGlobals());
  const make = (settings) => {
    const posted = [], context = fakeContext(), listeners = new Set();
    vi.stubGlobal('AudioWorkletNode', class {
      parameters = new Map();
      port = {
        postMessage: (message) => posted.push(message),
        addEventListener: (_, listener) => listeners.add(listener),
        removeEventListener: (_, listener) => listeners.delete(listener),
      };
      connect() {}
    });
    const tempo = new TempoMap(120, [{ beat: 2, bpm: 96 }]);
    setRenderPosition(context, 120, 1, () => 0.03, song(), tempo, 4);
    const effect = EffectFactory.deserialize({ id: 'fx', type: 'ModernDelay', settings }, context, 'aux');
    expect(effect).toBeInstanceOf(DelayEffect);
    return { effect, posted, listeners, context, tempo };
  };

  it('waits for the notes, with the song tempo and the time this insert receives sound', async () => {
    const { posted, listeners, context, tempo, effect } = make({ engine: 1, only: pick('b') });
    expect(effect.getParametersState().only).toEqual(pick('b'));
    const done = vi.fn(), ready = readyForRender(context).then(done);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    expect(posted).toEqual([{ type: 'clock', clock: { time: 0.03, beats: 1, bpm: 120, start: 0, end: null }, tempo },
      { type: 'notes', turns: [off(0), on(1), off(1.5)] }]);
    listeners.forEach((listener) => listener({ data: { type: 'heard' } }));
    await ready;
    expect(listeners.size).toBe(0);
    expect(done).toHaveBeenCalledOnce();
  });

  it('leaves the old engine and a cleared choice alone', async () => {
    for (const settings of [{ only: pick('a') }, { engine: 1, only: pick('gone') }, { engine: 1 }]) {
      const { context, posted } = make(settings);
      await readyForRender(context);
      expect(posted).toEqual([]);
    }
  });
});
