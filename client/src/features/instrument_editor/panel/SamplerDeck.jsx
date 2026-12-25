import { fetchSound } from '@/lib/audio/fetchSound';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { D, Dial, Group, Pick, Screen, Stack, Switch, U, clamp } from '@/components/plugins/kit';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { cleanSlices, detectSlices, keyName, noteOfSlice, sliceAt, sliceNotes, sliceWindows } from '@/lib/audio/instruments/sample/slices';
import { envelopeAt, recordingFor } from './recording';

const pan = { show: (x) => (Math.abs(x) < 0.01 ? 'C' : `${x < 0 ? 'L' : 'R'}${Math.round(Math.abs(x) * 100)}`), read: (t) => (/l/i.test(t) ? -1 : 1) * Math.abs(U.num.read(t)) / 100 };
const semitones = { show: (x) => `${x > 0 ? '+' : ''}${x.toFixed(Math.abs(x % 1) > 0.05 ? 1 : 0)} st`, read: U.semi.read };

/** The audio behind the instrument: the one already playing, else read from its file. */
function useBuffer(instrument, url = instrument.url) {
  const [buffer, setBuffer] = useState(null);
  useEffect(() => {
    const engine = AudioEngineGlobal.get();
    const instance = engine?.instruments?.get(instrument.id);
    const running = instance?.sampleBuffers?.get(url) || instance?.sampleBuffer;
    if (running?.getChannelData) {
      setBuffer(running);
      return undefined;
    }
    if (!url || !engine?.audioContext) return undefined;
    let gone = false;
    fetchSound(url).then((r) => r.arrayBuffer()).then((b) => engine.audioContext.decodeAudioData(b))
      .then((b) => !gone && setBuffer(b)).catch((e) => console.warn('Sample could not be read:', e));
    return () => { gone = true; };
  }, [instrument.id, url]);
  return buffer;
}

function usePeaks(buffer, count = 480, seconds = Infinity) {
  return useMemo(() => {
    if (!buffer) return null;
    const data = buffer.getChannelData(0);
    const size = Math.min(data.length, seconds * buffer.sampleRate) / count;
    const peaks = Array.from({ length: count }, (_, i) => {
      let max = 0;
      for (let j = Math.floor(i * size); j < (i + 1) * size; j++) max = Math.max(max, Math.abs(data[j] || 0));
      return max;
    });
    return { peaks, top: Math.max(1e-4, ...peaks) };
  }, [buffer, count, seconds]);
}

export function SampleScreen({ p, instrument, played, onPlay, onStop }) {
  const buffer = useBuffer(instrument);
  const { peaks, top } = usePeaks(buffer) || {};
  const { sampleStart, sampleEnd, reverse, slices } = p.v;
  const pressed = useRef(null);
  // Places are kept in the recording's own direction; a reversed sample is drawn, and played, from its end
  const turn = (x) => (reverse ? 1 - x : x);
  const from = reverse ? 1 - sampleEnd : sampleStart;
  const to = reverse ? 1 - sampleStart : sampleEnd;
  const [startKey, endKey] = reverse ? ['sampleEnd', 'sampleStart'] : ['sampleStart', 'sampleEnd'];
  const pieces = sliceWindows(p.v);

  const draw = (ctx, w, h) => {
    const mid = h / 2;
    D.line(ctx, 0, mid, w, mid);
    if (!peaks) return;
    const sounding = played && !played.off && pieces[played.note - noteOfSlice(0)];
    const step = (w * (1 - 2 * EDGE)) / peaks.length;
    peaks.forEach((_, i) => {
      const x = i / peaks.length;
      const own = turn(x);
      const size = Math.max(1, (peaks[reverse ? peaks.length - 1 - i : i] / top) * h * 0.38);
      const heard = x >= from && x <= to;
      ctx.fillStyle = D.tone(!heard ? 0.22 : sounding && !(own >= sounding.start && own < sounding.end) ? 0.45 : 0.9);
      ctx.fillRect(w * EDGE + i * step, mid - size, Math.max(1, step - 0.8), size * 2);
    });
    let free = -Infinity;
    pieces.map((piece, i) => [w * place(Math.min(turn(piece.start), turn(piece.end))), i]).sort((a, b) => a[0] - b[0]).forEach(([x, i]) => {
      if (x < free) return; // no room for its name
      const name = `${i + 1}  ${keyName(noteOfSlice(i))}`;
      D.text(ctx, name, x + 5, h - 10, { size: 12, alpha: 0.9 });
      free = x + ctx.measureText(name).width + 8;
    });
    if (!pieces.length) D.text(ctx, 'Double-click to cut', w - 14, h - 10, { size: 12, align: 'right' });
  };

  const setCuts = (cuts) => p.set({ slices: cleanSlices(cuts, buffer?.duration), ...(!slices.length && cuts.length && { cutItself: true }) });
  const gap = 0.01 / (buffer?.duration || 1);
  const handles = [
    ...slices.map((cut, i) => ({
      id: `cut${i}`, shape: 'line', axis: 'x', label: `Cut ${i + 1}`, x: place(turn(cut)), y: 0.5,
      onDrag: ({ x }) => setCuts(slices.map((c, k) => (k === i ? clamp(turn(read(x)), (slices[i - 1] ?? 0) + gap, (slices[i + 1] ?? 1) - gap) : c))),
      onReset: () => setCuts(slices.filter((_, k) => k !== i)),
    })),
    { id: 'from', shape: 'line', axis: 'x', label: 'Start', x: place(from), y: 0.5, onDrag: ({ x }) => p.set(startKey, turn(clamp(read(x), 0, to - 0.01))), onReset: () => p.set(startKey, turn(0)) },
    { id: 'to', shape: 'line', axis: 'x', label: 'End', x: place(to), y: 0.5, onDrag: ({ x }) => p.set(endKey, turn(clamp(read(x), from + 0.01, 1))), onReset: () => p.set(endKey, turn(1)) },
  ];
  const under = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    return turn(clamp(read((e.clientX - r.left) / r.width), 0, 1));
  };
  const letGo = () => {
    if (pressed.current !== null) onStop(pressed.current);
    pressed.current = null;
  };
  return (
    <Screen label="Waveform with the part that plays and its cuts" draw={draw} handles={handles}>
      <div className="inst-wave" title={pieces.length ? 'Click a piece to hear it. Double-click to cut; double-click a line to remove it.' : undefined}
        onPointerDown={(e) => {
          const piece = e.button === 0 ? sliceAt(p.v, under(e)) : -1;
          if (piece < 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          pressed.current = noteOfSlice(piece);
          onPlay(pressed.current);
        }}
        onPointerUp={letGo} onPointerCancel={letGo}
        onDoubleClick={(e) => setCuts([...slices, under(e)])} />
      <SliceTools p={p} instrument={instrument} buffer={buffer} />
    </Screen>
  );
}

// Room at both ends, so the start and end lines can be grabbed without touching the window's edge
const EDGE = 0.018;
const place = (x) => EDGE + x * (1 - 2 * EDGE);
const read = (x) => (x - EDGE) / (1 - 2 * EDGE);

const FILTERS = [{ value: 'lowpass', label: 'Low pass' }, { value: 'bandpass', label: 'Band pass' }, { value: 'highpass', label: 'High pass' }, { value: 'notch', label: 'Notch' }];

function Envelope({ p, size = 's' }) {
  // Touching a time is asking for the envelope
  const at = (key) => ({ ...p.bind(key), onChange: (x) => p.set({ [key]: x, envelopeEnabled: true }) });
  return (
    <Group label={<Switch label="Envelope" on={true} off={false} {...p.bind('envelopeEnabled')} />}>
      <Dial size={size} label="Attack" min={0} max={2000} unit={U.ms} {...at('attack')} />
      <Dial size={size} label="Decay" min={0} max={3000} unit={U.ms} {...at('decay')} />
      <Dial size={size} label="Sustain" min={0} max={100} unit={U.pct100} {...at('sustain')} />
      <Dial size={size} label="Release" min={5} max={4000} curve="log" unit={U.ms} {...at('release')} />
    </Group>
  );
}

/** Cut the recording into pieces, each on its own key, and write them into the pattern. */
function SliceTools({ p, instrument, buffer }) {
  const patternId = useArrangementStore((s) => s.activePatternId);
  const taken = useArrangementStore((s) => s.patterns[patternId]?.data?.[instrument.id]?.length > 0);
  const count = sliceWindows(p.v).length;
  const write = () => {
    const { notes, steps } = sliceNotes(p.v, buffer.duration, usePlaybackStore.getState().bpm);
    const { patterns, setPatternLength } = useArrangementStore.getState();
    const { length = 64, settings } = patterns[patternId];
    if (steps > (settings?.length || length)) setPatternLength(patternId, steps);
    useInstrumentsStore.getState().updatePatternNotes(instrument.id, notes);
  };
  return (
    <div className="inst-slices">
      <button type="button" disabled={!buffer}
        onClick={() => { const cuts = detectSlices(buffer); p.set({ slices: cuts, ...(cuts.length && { cutItself: true }) }); }}>Cut at hits</button>
      {count > 0 && (
        <>
          <button type="button" disabled={!buffer || !patternId || taken} onClick={write}
            title={taken ? 'This channel already has notes in this pattern' : 'Put the pieces into the pattern, one after the other'}>Write notes</button>
          <button type="button" onClick={() => p.set('slices', [])}>Remove cuts</button>
        </>
      )}
    </div>
  );
}

export function SampleDeck({ p }) {
  return (
    <>
      <Group>
        <Dial size="l" label="Pitch" min={-24} max={24} step={0.1} unit={semitones} {...p.bind('pitch')} />
        <Dial label="Volume" min={0} max={2} unit={U.gainDb} {...p.bind('gain')} />
        <Dial label="Pan" min={-1} max={1} unit={pan} {...p.bind('pan')} />
        <Stack>
          <Switch label="Reverse" on={true} off={false} {...p.bind('reverse')} />
          <Switch label="Loop" on={true} off={false} {...p.bind('loop')} />
          <Switch label="Cut itself" on={true} off={false} {...p.bind('cutItself')} />
        </Stack>
      </Group>
      <Envelope p={p} />
      <Group label="Filter">
        <Pick label="Type" options={FILTERS} {...p.bind('filterType')} />
        <Dial size="s" label="Cutoff" min={20} max={20000} curve="log" unit={U.hz} {...p.bind('filterCutoff')} />
        <Dial size="s" label="Resonance" min={0.1} max={20} unit={U.num} {...p.bind('filterResonance')} />
      </Group>
    </>
  );
}

/** The recording behind the last key you played, in the shape the dials give it. */
export function KeymapScreen({ p, instrument, played }) {
  const note = played?.note ?? 60;
  const recording = useMemo(() => recordingFor(instrument.multiSamples, note, played?.velocity), [instrument.multiSamples, note, played?.velocity]);
  const buffer = useBuffer(instrument, recording?.url);
  // A piano rings for a quarter of a minute; the part that matters is at the front
  const length = buffer?.duration || 1;
  const seconds = Math.min(length, Math.max(4, Math.ceil(p.v.sampleStart * length) + 1));
  const { peaks, top } = usePeaks(buffer, 480, seconds) || {};
  const from = (p.v.sampleStart * length) / seconds;
  const rate = 2 ** ((note + (p.v.pitch || 0) - (recording?.midiNote ?? note)) / 12);

  const draw = (ctx, w, h, now) => {
    const mid = h * 0.47;
    D.line(ctx, 0, mid, w, mid);
    if (!peaks) return;
    const x = (at) => w * place(at);
    const off = played?.off ? (played.off - played.on) / 1000 : Infinity;
    const step = (w * (1 - 2 * EDGE)) / peaks.length;
    peaks.forEach((peak, i) => {
      const at = i / peaks.length;
      const size = Math.sqrt(peak / top) * h * 0.38; // closer to how loud it seems
      const heard = size * envelopeAt(p.v, ((at - from) * seconds) / rate, off);
      ctx.fillStyle = D.tone(0.2);
      ctx.fillRect(x(at), mid - Math.max(0.5, size), Math.max(1, step - 0.8), Math.max(1, size * 2));
      if (heard < 0.5) return;
      ctx.fillStyle = D.tone(0.9);
      ctx.fillRect(x(at), mid - heard, Math.max(1, step - 0.8), heard * 2);
    });
    for (let s = 1; s < seconds; s++) D.text(ctx, `${s} s`, x(s / seconds), h - 10, { size: 12, align: 'center' });
    D.text(ctx, keyName(note), x(0) + 8, h - 10, { size: 12, alpha: 0.9 });

    // Where the note is now
    const gone = played ? (now - played.on) / 1000 : Infinity;
    if (gone < 0 || envelopeAt(p.v, gone, off) <= 0) return;
    let at = from + (gone * rate) / seconds;
    const loop = recording.sustainLoop;
    if (loop && at > loop.end / seconds) at = (loop.start + ((at * seconds - loop.start) % (loop.end - loop.start))) / seconds;
    if (at < 1) D.line(ctx, x(at), 0, x(at), h - 28, D.tone(0.7), 1);
  };
  const handles = [
    { id: 'from', shape: 'line', axis: 'x', label: 'Start', text: U.ms.show(from * seconds * 1000), x: place(from), y: 0.5, onDrag: ({ x }) => p.set('sampleStart', clamp((read(x) * seconds) / length, 0, 0.5)), onReset: () => p.set('sampleStart', 0) },
  ];
  return <Screen label="The recording behind the last note, with the part that plays" draw={draw} handles={handles} />;
}

export function KeymapDeck({ p }) {
  return (
    <>
      <Group>
        <Dial size="l" label="Volume" min={0} max={2} unit={U.gainDb} {...p.bind('gain')} />
        <Dial label="Pitch" min={-24} max={24} step={1} unit={semitones} {...p.bind('pitch')} />
        <Dial label="Tone" min={200} max={20000} curve="log" unit={U.hz} {...p.bind('filterCutoff')} />
      </Group>
      <Envelope p={p} size="m" />
    </>
  );
}
