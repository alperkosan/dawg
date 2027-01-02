import React, { useEffect, useMemo, useRef, useState } from 'react';
import { D, Dial, Group, Pick, Screen, Switch, U, clamp } from '@/components/plugins/kit';
import { Faceplate } from '@/components/plugins/kit/Faceplate';
import { DRUM_SOUNDS, padRecordings } from '@/config/drumKits';
import { FIRST_PAD, FULL_DECAY, PAD_COUNT, padAt } from '@/lib/audio/instruments/sample/pads';
import { keyName } from '@/lib/audio/instruments/sample/slices';
import { getPreviewManager } from '@/lib/audio/preview';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { CYCLES, cycleOf } from '@/lib/audio/rowCycles';
import { patternSteps } from '@/lib/automation/automationValues';
import commandManager from '@/lib/commands/CommandManager';
import { SetCycleCommand } from '@/lib/commands/SetCycleCommand';
import { useArrangementStore } from '@/store/useArrangementStore';
import { channelOfPad, withChannel } from '@/lib/audio/padRoutes';
import { freeTrack } from '@/services/drumKits';
import { mixerStep } from '@/store/mixerHistory';
import { useMixerStore } from '@/store/useMixerStore';
import { useRenderer } from '@/services/CanvasRenderManager';
import { recordingFor } from './recording';
import { SwingDial } from './SwingDial';
import { pan, semitones, useBuffer, usePeaks } from './sampleParts';

const NOTES = Array.from({ length: PAD_COUNT }, (_, i) => FIRST_PAD + 12 - 4 * Math.floor(i / 4) + (i % 4)); // lowest row at the bottom
const FLASH = 0.13; // seconds until a lit pad has faded to a third
const decay = U.ring;
const SOUNDS = [{ value: '', label: 'Empty' }, ...DRUM_SOUNDS.map(({ sound, name, kit }) => ({ value: sound, label: name, group: kit }))];

/** Everything this kit is playing now, from the pattern and from the pads: [{ note, velocity, ago }] */
function sounding(id) {
  const preview = getPreviewManager();
  const players = [AudioEngineGlobal.get()?.instruments?.get(id), preview?.currentInstrument?.id === id ? preview.previewInstrument : null];
  return players.flatMap((player) => (player?.hits || []).map((hit) => ({ ...hit, ago: player.audioContext.currentTime - hit.time }))).filter((hit) => hit.ago >= 0);
}

function Pads({ p, channels, selected, onSelect, onPlay, onStop }) {
  const grid = useRef(null);
  const held = useRef(null);
  const letGo = () => {
    if (held.current !== null) onStop(held.current);
    held.current = null;
  };
  const latest = useRef(letGo);
  latest.current = letGo;
  useEffect(() => () => latest.current(), []);

  const hit = (note, velocity) => {
    letGo();
    onSelect(note);
    if (!padAt(p.v.pads, note)) return;
    held.current = note;
    onPlay(note, velocity);
  };

  useRenderer(() => {
    const lit = {};
    for (const { note, velocity, ago } of sounding(p.id)) {
      const pad = padAt(p.v.pads, note)?.note;
      lit[pad] = Math.max(lit[pad] || 0, (0.45 + 0.55 * velocity / 127) * Math.exp(-ago / FLASH));
    }
    for (const el of grid.current?.children || []) {
      const level = (lit[el.dataset.note] || 0).toFixed(2);
      if (el.dataset.lit === level) continue;
      el.dataset.lit = level;
      el.style.setProperty('--lit', level);
    }
  }, 5, 16, []);

  return (
    <div className="inst-pads" ref={grid}>
      {NOTES.map((note) => {
        const pad = p.v.pads.find((x) => x.note === note);
        return (
          <button key={note} type="button" data-note={note} aria-pressed={note === selected} data-empty={!pad || undefined} data-muted={pad?.muted || undefined}
            aria-label={`${pad?.name || 'Empty'}, ${keyName(note)}`} title={pad ? 'Lower on the pad is louder' : 'Click to choose a sound for this pad'}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              const r = e.currentTarget.getBoundingClientRect();
              e.currentTarget.setPointerCapture(e.pointerId);
              hit(note, Math.round(45 + 82 * clamp((e.clientY - r.top) / r.height, 0, 1)));
            }}
            onPointerUp={letGo} onPointerCancel={letGo}
            onKeyDown={(e) => { if (/^( |Enter)$/.test(e.key) && !e.repeat) { e.preventDefault(); hit(note, 100); } }}
            onKeyUp={letGo}>
            <b>{pad?.name}</b><span>{keyName(note)}{channels[note] && ` → ${channels[note]}`}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The recording on the chosen pad, and how much of it is heard. */
function PadScreen({ p, pad, velocity, onChange }) {
  const recording = useMemo(() => (pad ? recordingFor(padRecordings([pad]), pad.note, velocity) : null), [pad?.sound, pad?.note, velocity]); // eslint-disable-line react-hooks/exhaustive-deps
  const buffer = useBuffer(p, recording?.url);
  const { peaks, top } = usePeaks(pad && buffer, 200) || {};
  const seconds = (buffer?.duration || 1) / 2 ** ((pad?.pitch || 0) / 12);
  const until = !pad || pad.decay >= FULL_DECAY ? Infinity : pad.decay / 1000;
  const heard = (t) => (until === Infinity ? 1 : Math.max(0, 1 - t / until));
  const PAD = 0.03;
  const place = (t) => PAD + clamp(t / seconds, 0, 1) * (1 - 2 * PAD);

  const draw = (ctx, w, h) => {
    const mid = h * 0.52;
    D.line(ctx, 0, mid, w, mid);
    if (!peaks) return D.text(ctx, pad ? '' : 'Empty pad', w / 2, mid - 12, { size: 13, align: 'center' });
    const step = (w * (1 - 2 * PAD)) / peaks.length;
    peaks.forEach((peak, i) => {
      const x = w * PAD + i * step;
      const size = Math.sqrt(peak / top) * h * 0.33;
      const loud = size * heard((i / peaks.length) * seconds);
      ctx.fillStyle = D.tone(0.2);
      ctx.fillRect(x, mid - Math.max(0.5, size), Math.max(1, step - 0.8), Math.max(1, size * 2));
      ctx.fillStyle = D.tone(0.9);
      if (loud >= 0.5) ctx.fillRect(x, mid - loud, Math.max(1, step - 0.8), loud * 2);
    });
    D.text(ctx, pad.name, w * PAD, 22, { size: 15, weight: 700, alpha: 1 });
    for (const { note, ago } of sounding(p.id)) {
      if (padAt(p.v.pads, note) === pad && ago < Math.min(seconds, until)) D.line(ctx, w * place(ago), 34, w * place(ago), h, D.tone(0.7), 1);
    }
  };
  const handles = pad && buffer ? [{
    id: 'decay', shape: 'line', axis: 'x', label: 'Decay', text: decay.show(pad.decay), x: place(Math.min(until, seconds)), y: 0.5,
    onDrag: ({ x }) => {
      const t = ((x - PAD) / (1 - 2 * PAD)) * seconds;
      onChange({ decay: t >= seconds * 0.985 ? FULL_DECAY : Math.max(20, t * 1000) });
    },
    onReset: () => onChange({ decay: FULL_DECAY }),
  }] : [];
  return <Screen label="The recording on the chosen pad, and how long it is heard" draw={draw} handles={handles} />;
}

/** A drum kit: sixteen pads to play, and the settings of the one touched last. */
export function DrumKit({ p, played, onPlay, onStop }) {
  const [selected, setSelected] = useState(FIRST_PAD);
  // A pad played on the computer keyboard is the one you mean
  useEffect(() => { if (played) setSelected(padAt(p.v.pads, played.note)?.note ?? played.note); }, [played?.on]); // eslint-disable-line react-hooks/exhaustive-deps

  const pad = p.v.pads.find((x) => x.note === selected);
  const change = (values) => p.set('pads', p.v.pads.map((x) => (x.note === selected ? { ...x, ...values } : x)));
  const made = DRUM_SOUNDS.find((x) => x.sound === pad?.sound);
  const bind = (key, rest) => ({ value: pad?.[key] ?? rest, defaultValue: made?.[key] ?? rest, disabled: !pad, onChange: (x) => change({ [key]: x }), automate: pad && p.place(`pads.${pad.note}.${key}`, pad.name) });
  const tracks = useMixerStore((state) => state.mixerTracks), channel = channelOfPad(p.v.pads, pad, (id) => id !== p.trackId && tracks.some((track) => track.id === id));
  const places = useMemo(() => [
    { value: '', label: 'With the kit' }, { value: 'new', label: 'New channel' },
    ...tracks.filter(({ id, type }) => type !== 'master' && id !== p.trackId).map(({ id, name }) => ({ value: id, label: name || id, group: 'Mixer' })),
  ], [tracks, p.trackId]);
  const channels = Object.fromEntries(p.v.pads.map((each) => [each.note, tracks.find(({ id }) => id !== p.trackId && id === channelOfPad(p.v.pads, each))?.name]));
  const send = (to) => {
    let id = to;
    if (to === 'new') mixerStep({ what: 'add' }, () => {
      id = freeTrack();
      useMixerStore.getState().setTrackName(id, pad.name);
      useMixerStore.getState().setTrackColor(id, useMixerStore.getState().mixerTracks.find((track) => track.id === p.trackId)?.color);
    });
    p.set('pads', withChannel(p.v.pads, pad.note, id));
    if (id) useMixerStore.getState().setActiveChannelId(id); // its effects are what comes next
  };
  // Belongs to the open pattern, like the notes: not to the sound
  const patternId = useArrangementStore((state) => state.activePatternId), cycle = useArrangementStore((state) => cycleOf(state.patterns[state.activePatternId], p.id, pad?.note)) ?? '';
  const period = useArrangementStore((state) => patternSteps(state.patterns[state.activePatternId]));
  const lengths = [{ value: '', label: 'The pattern' }, ...CYCLES.filter((steps) => steps < period || steps === cycle).map((steps) => ({ value: steps, label: `${steps} steps` }))];
  const repeat = (steps) => {
    const command = new SetCycleCommand(patternId, [p.id], steps || null, pad.note);
    if (command.changes) commandManager.execute(command);
  };
  const choose = (sound) => {
    const { kit, ...drum } = DRUM_SOUNDS.find((x) => x.sound === sound) || {}; // eslint-disable-line no-unused-vars
    const others = p.v.pads.filter((x) => x.note !== selected);
    p.set('pads', drum.sound ? [...others, { ...drum, note: selected, ...(channel && { channel }) }].sort((a, b) => a.note - b.note) : others);
  };

  return (
    <Faceplate plugin={p} screen={(
      <div className="inst-kit">
        <Pads p={p} channels={channels} selected={selected} onSelect={setSelected} onPlay={onPlay} onStop={onStop} />
        <PadScreen p={p} pad={pad} velocity={played?.velocity} onChange={change} />
      </div>
    )}>
      <Group label={<Pick label="Sound" options={SOUNDS} value={pad?.sound ?? ''} onChange={choose} />}>
        <Switch label="Mute" on={true} off={false} {...bind('muted', false)} />
      </Group>
      <Group label={<Pick label="Mixer" options={places} value={channel ?? ''} disabled={!pad} onChange={send} />}>
        <Pick label="Repeats after" options={lengths} value={cycle} disabled={!pad} onChange={repeat} />
      </Group>
      <div className="inst-kit-dials">
        <Group>
          <Dial size="l" label="Volume" min={0} max={2} unit={U.gainDb} {...bind('gain', 1)} />
          <Dial label="Pan" min={-1} max={1} unit={pan} {...bind('pan', 0)} />
          <Dial label="Tune" min={-24} max={24} step={1} unit={semitones} {...bind('pitch', 0)} />
          <Dial label="Decay" min={20} max={FULL_DECAY} curve="log" unit={decay} {...bind('decay', FULL_DECAY)} />
        </Group>
        <Group><SwingDial p={p} pad={pad} /></Group>
      </div>
      <Group end label="Whole kit">
        <Dial size="s" label="Volume" min={0} max={2} unit={U.gainDb} {...p.bind('gain')} />
        <Dial size="s" label="Tune" min={-12} max={12} step={1} unit={semitones} {...p.bind('pitch')} />
        <Dial size="s" label="Tone" min={200} max={20000} curve="log" unit={U.hz} {...p.bind('filterCutoff')} />
      </Group>
    </Faceplate>
  );
}
