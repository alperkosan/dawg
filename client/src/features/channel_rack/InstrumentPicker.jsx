import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Plus, Search, X } from 'lucide-react';
import { InstrumentIcon } from '@/components/icons/InstrumentIcons';
import { NewMark } from '@/components/common/NewMark';
import { INSTRUMENT_CATEGORIES, MULTI_SAMPLER_PRESETS, ZENITH_SYNTH_PRESETS, createInstrumentFromPreset } from '@/config/instrumentCategories';
import { DRUM_KITS } from '@/config/drumKits';
import { GUITAR_RIGS, riggedInstrument } from '@/config/guitarRigs';
import { instrumentKind } from '@/config/instrumentNames';
import { recordingById, recordingOf } from '@/config/layers';
import { LAYERED_PRESETS, layeredInstrument } from '@/config/layeredPresets';
import { patchToPreset } from '@/lib/audio/synth/synthPatch';
import { SynthMasterFX } from '@/lib/audio/synth/SynthMasterFX';
import { VASynth } from '@/lib/audio/synth/VASynth';
import { ZenithSynth } from '@/lib/audio/synth/ZenithSynth';
import { getZenithPreset } from '@/lib/audio/synth/zenithPresets';
import { completeSounds, layerNames, listPresets, presetPatch } from '@/services/instrumentPresets';
import { useNewItems } from '@/hooks/useNewItems';
import { useLocale } from '@/store/useLocaleStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { loadForListening } from '@/lib/audio/synth/recordedOsc';
import { playLayered } from './layeredAudition';
import './InstrumentPicker.css';
import { speakers } from '@/lib/audio/speakers';

const GROUPS = {
  all: { icon: 'sampler', en: 'All', tr: 'Tümü' },
  own: { icon: 'synth', en: 'Yours', tr: 'Senin seslerin' },
  kits: { icon: 'drum', en: 'Drum Kits', tr: 'Davul Kitleri' },
  guitar: { icon: 'guitar', en: 'Guitar Rigs', tr: 'Pedallı Gitar' },
  layered: { icon: 'pad', en: 'Layered', tr: 'Katmanlı' },
  acoustic: { icon: 'guitar', en: 'Acoustic', tr: 'Akustik' },
  keys: { icon: 'keys', en: 'Keys', tr: 'Tuşlu' },
  pluck: { icon: 'pluck', en: 'Pluck', tr: 'Pluck' },
  lead: { icon: 'lead', en: 'Lead', tr: 'Lead' },
  pad: { icon: 'pad', en: 'Pad', tr: 'Pad' },
  bass: { icon: 'sub', en: 'Bass', tr: 'Bas' },
  fx: { icon: 'fx', en: 'FX', tr: 'Efekt' },
};

const factoryItems = (category, type, groups) => Object.entries(groups).flatMap(([group, { presets }]) => presets.filter(({ layeredOnly, retired }) => !layeredOnly && !retired).map((preset) => ({
  key: `${category}:${preset.id}`, group, type, name: preset.name, color: preset.color, presetName: preset.presetName, multiSamples: preset.multiSamples, added: preset.added,
  make: (name) => createInstrumentFromPreset(category, preset, { customName: name }),
})));

const kitItems = DRUM_KITS.map((kit) => ({
  key: `kit:${kit.id}`, group: 'kits', icon: 'drum', name: kit.name, color: kit.color, preview: kit.preview, added: kit.added,
  make: (name) => ({ kit, name }),
}));

// A guitar with its amp and pedals: the made line says which recording it is
const rigItems = GUITAR_RIGS.map((rig) => ({
  key: `rig:${rig.id}`, group: 'guitar', name: rig.name, color: rig.color, added: rig.added, made: recordingById(rig.recording).name, icon: 'guitar',
  played: { data: riggedInstrument(rig), phrase: rig.phrase, effects: rig.effects },
  make: (name) => ({ rig: riggedInstrument(rig, name), effects: rig.effects }),
}));

const layeredItems = LAYERED_PRESETS.map((preset) => ({
  key: `layered:${preset.id}`, group: 'layered', name: preset.name, color: preset.color, added: preset.added,
  made: layerNames(recordingOf(preset), preset.patch.back), played: { data: layeredInstrument(preset), phrase: preset.phrase },
  icon: instrumentKind({ name: preset.name, multiSamples: preset.multiSamples, back: preset.patch.back }),
  make: (name) => layeredInstrument(preset, name),
}));

const FACTORY = [
  ...kitItems,
  ...rigItems,
  ...layeredItems,
  ...factoryItems(INSTRUMENT_CATEGORIES.MULTI_SAMPLER, 'sample', MULTI_SAMPLER_PRESETS),
  ...factoryItems(INSTRUMENT_CATEGORIES.ZENITH_SYNTH, 'zenith', ZENITH_SYNTH_PRESETS),
];

/** Sounds the user saved, opened from a pack or downloaded. */
const ownItems = () => [...completeSounds('sample').map((preset) => {
  const { name: recording, color, kind } = recordingById(preset.recording);
  const make = (name) => ({ id: `sample_${Date.now()}`, type: 'sample', name, color, presetId: preset.id, multiSamples: preset.multiSamples, ...presetPatch('sample', preset) });
  return { key: `own:sample:${preset.id}`, group: 'own', icon: kind, name: preset.name, color, made: layerNames(preset.recording, preset.patch.back) || recording, played: { data: make(preset.name) }, make };
}), ...['zenith', 'vasynth'].flatMap((type) => {
  const { user, factory } = listPresets(type);
  return [...user, ...factory.filter((p) => p.patch)].map((preset) => {
    const patch = presetPatch(type, preset);
    return {
      key: `own:${type}:${preset.id}`, group: 'own', type, name: preset.name, patch,
      make: (name) => ({ id: `${type}_${Date.now()}`, type, name, color: '#888888', presetId: preset.id, ...patch }),
    };
  });
})];

/** Plays a short phrase that suits the kind of sound, through the same synth and effects the project uses. */
async function playRealSynthAudition(ctx, item) {
  const { type, patch, presetName } = item;
  const preset = patch ? patchToPreset(type, patch) : getZenithPreset(presetName);
  if (!preset) return { stop: () => {}, durationMs: 400 };
  const Synth = type === 'vasynth' ? VASynth : ZenithSynth;

  const group = item.group;
  // Musical audition phrases (MIDI note, start offset sec, hold sec, velocity)
  let events;
  let tailHold = 0.75;

  if (group === 'bass') {
    events = [
      { note: 48, start: 0.0, dur: 0.36, vel: 112 },
      { note: 48, start: 0.42, dur: 0.22, vel: 96 },
      { note: 43, start: 0.68, dur: 0.48, vel: 108 },
    ];
    tailHold = 0.45;
  } else if (group === 'pluck') {
    events = [
      { note: 60, start: 0.0, dur: 0.22, vel: 108 },
      { note: 63, start: 0.16, dur: 0.22, vel: 100 },
      { note: 67, start: 0.32, dur: 0.22, vel: 105 },
      { note: 70, start: 0.48, dur: 0.32, vel: 112 },
      { note: 72, start: 0.68, dur: 0.4, vel: 100 },
    ];
    tailHold = 0.95;
  } else if (group === 'lead') {
    if (preset.voiceMode === 'mono') {
      events = [
        { note: 60, start: 0.0, dur: 0.28, vel: 106 },
        { note: 63, start: 0.25, dur: 0.26, vel: 102 },
        { note: 67, start: 0.48, dur: 0.52, vel: 112 },
      ];
    } else {
      // Poly stadium/brass lead: lush power triad
      events = [
        { note: 60, start: 0.0, dur: 0.85, vel: 104 },
        { note: 63, start: 0.02, dur: 0.83, vel: 96 },
        { note: 67, start: 0.04, dur: 0.81, vel: 102 },
        { note: 72, start: 0.06, dur: 0.79, vel: 92 },
      ];
    }
    tailHold = 0.85;
  } else if (group === 'pad') {
    // Lush Cmin9 atmospheric chord
    events = [
      { note: 48, start: 0.0, dur: 1.25, vel: 92 },
      { note: 55, start: 0.03, dur: 1.22, vel: 88 },
      { note: 60, start: 0.06, dur: 1.19, vel: 94 },
      { note: 63, start: 0.09, dur: 1.16, vel: 90 },
      { note: 67, start: 0.12, dur: 1.13, vel: 86 },
      { note: 70, start: 0.15, dur: 1.1, vel: 82 },
    ];
    tailHold = 1.25;
  } else if (group === 'fx') {
    events = [{ note: 48, start: 0.0, dur: 1.1, vel: 118 }];
    tailHold = 1.1;
  } else {
    // Keys & Bells: expressive strummed Cmin9 chord
    events = [
      { note: 48, start: 0.0, dur: 0.95, vel: 100 },
      { note: 55, start: 0.03, dur: 0.92, vel: 94 },
      { note: 63, start: 0.06, dur: 0.89, vel: 102 },
      { note: 67, start: 0.09, dur: 0.86, vel: 96 },
      { note: 70, start: 0.12, dur: 0.83, vel: 92 },
    ];
    tailHold = 1.05;
  }

  // The phrase begins once the recordings in the slots are here
  const recordings = await loadForListening(preset.oscillators, ctx, events.map(({ note, vel }) => ({ note, vel })));
  const now = ctx.currentTime + 0.015;
  const fx = new SynthMasterFX(ctx);
  const outGain = ctx.createGain();
  outGain.gain.setValueAtTime(0.62, now);
  fx.output.connect(outGain);
  outGain.connect(speakers(ctx));
  fx.update(preset);

  const voices = [];
  const timers = [];
  let disposed = false;

  const isMono = preset.voiceMode === 'mono';
  let monoVoice = null;

  events.forEach((ev, idx) => {
    const startSec = now + ev.start;
    const stopSec = startSec + ev.dur;

    if (isMono) {
      if (!monoVoice) {
        monoVoice = new Synth(ctx);
        monoVoice.recordings = recordings;
        monoVoice.loadPreset(preset);
        monoVoice.masterGain.connect(fx.input);
        voices.push(monoVoice);
      }
      const triggerDelayMs = Math.max(0, Math.round(ev.start * 1000));
      timers.push(setTimeout(() => {
        if (disposed) return;
        monoVoice.noteOn(ev.note, ev.vel, ctx.currentTime);
      }, triggerDelayMs));
      if (idx === events.length - 1) {
        timers.push(setTimeout(() => {
          if (disposed) return;
          monoVoice.noteOff(ctx.currentTime);
        }, Math.round((ev.start + ev.dur) * 1000)));
      }
    } else {
      const voice = new Synth(ctx);
      voice.recordings = recordings;
      voice.loadPreset(preset);
      voice.masterGain.connect(fx.input);
      voice.noteOn(ev.note, ev.vel, startSec);
      voice.noteOff(stopSec);
      voices.push(voice);
    }
  });

  const lastEndSec = Math.max(...events.map((e) => e.start + e.dur));
  const totalMs = Math.round((lastEndSec + tailHold) * 1000);

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    timers.forEach((id) => clearTimeout(id));
    try {
      const t = ctx.currentTime;
      outGain.gain.cancelScheduledValues(t);
      outGain.gain.setTargetAtTime(0.0001, t, 0.02);
    } catch { /* ignore */ }
    setTimeout(() => {
      voices.forEach((v) => {
        try { v.dispose(); } catch { /* ignore */ }
      });
      try { fx.dispose(); } catch { /* ignore */ }
      try { outGain.disconnect(); } catch { /* ignore */ }
    }, 90);
  };

  timers.push(setTimeout(cleanup, totalMs + 150));

  return {
    stop: cleanup,
    durationMs: totalMs,
  };
}

/** A soft minor seventh chord from the recording nearest to middle C. */
/** A kit is heard as a short beat, played through its own effects. */
async function playRecordedAudition(ctx, { preview }) {
  const audio = await ctx.decodeAudioData(await (await fetch(preview)).arrayBuffer());
  const source = ctx.createBufferSource();
  const gain = ctx.createGain();
  source.buffer = audio;
  source.connect(gain).connect(speakers(ctx));
  source.start();
  return {
    durationMs: Math.round(audio.duration * 1000),
    stop: () => {
      gain.gain.setTargetAtTime(0, ctx.currentTime, 0.01);
      try { source.stop(ctx.currentTime + 0.06); } catch { /* already over */ }
    },
  };
}

async function playSampleAudition(ctx, item) {
  const fromMiddle = (s) => Math.abs(s.midiNote - 60) * 128 + Math.abs((s.velocityRange?.max ?? 100) - 100);
  const c4 = item.multiSamples.reduce((best, s) => (fromMiddle(s) < fromMiddle(best) ? s : best));
  const response = await fetch(c4.url);
  const arrayBuffer = await response.arrayBuffer();
  const audioBuffer = await ctx.decodeAudioData(arrayBuffer);

  const now = ctx.currentTime + 0.015;
  const intervals = [0, 3, 7, 10]; // Cmin7 chord
  const sources = [];
  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.45, now);
  masterGain.connect(speakers(ctx));

  intervals.forEach((semi, idx) => {
    const src = ctx.createBufferSource();
    src.buffer = audioBuffer;
    src.playbackRate.setValueAtTime(Math.pow(2, semi / 12), now + idx * 0.032);
    const voiceGain = ctx.createGain();
    voiceGain.gain.setValueAtTime(idx === 0 ? 1.0 : 0.78, now + idx * 0.032);
    src.connect(voiceGain);
    voiceGain.connect(masterGain);
    src.start(now + idx * 0.032);
    sources.push(src);
  });

  const durationMs = Math.min(2400, Math.max(900, Math.round(audioBuffer.duration * 1000)));
  return {
    durationMs,
    stop: () => {
      sources.forEach((s) => { try { s.stop(); } catch { /* already over */ } });
      masterGain.disconnect();
    },
  };
}

/** Listen with one click, add with a double click, the plus, Enter or the button. */
/** `replacing`: the channel that gets another sound, instead of a new channel. It keeps its name unless another is written. */
export default function InstrumentPicker({ onSelectInstrument, onClose, replacing }) {
  const { locale, t } = useLocale();
  const isTr = locale === 'tr';
  const [group, setGroup] = useState('all');
  const [query, setQuery] = useState('');
  const [selectedKey, setSelectedKey] = useState(null);
  const [name, setName] = useState('');
  const [playing, setPlaying] = useState(null);
  const { isNew, markTried } = useNewItems();

  const items = useMemo(() => [...ownItems(), ...FACTORY], []);
  const groups = useMemo(() => Object.keys(GROUPS).filter((g) => g === 'all' || items.some((i) => i.group === g)), [items]);
  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    // A search looks everywhere, whichever kind is open
    if (q) return items.filter((i) => [i.name, i.made || '', GROUPS[i.group].en, GROUPS[i.group].tr].some((x) => x.toLocaleLowerCase().includes(q)));
    return items.filter((i) => group === 'all' || i.group === group);
  }, [items, group, query]);
  const selected = visible.find((i) => i.key === selectedKey) || visible[0] || null;
  useEffect(() => setName(replacing?.name || selected?.name || ''), [selected?.key, replacing?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Listening
  const context = useRef(null);
  const sound = useRef({ run: 0 });
  const stop = useCallback(() => {
    sound.current.run++;
    clearTimeout(sound.current.timer);
    sound.current.stop?.();
    sound.current.stop = null;
    setPlaying(null);
  }, []);
  useEffect(() => () => {
    stop();
    const ctx = context.current;
    if (ctx) setTimeout(() => ctx.close(), 300); // after the fade
  }, [stop]);

  const listen = useCallback(async (item) => {
    const again = playing === item.key;
    stop();
    if (again) return;
    const { run } = sound.current;
    setPlaying(item.key);
    markTried(item.key);
    try {
      context.current ||= new AudioContext();
      const ctx = context.current;
      if (ctx.state === 'suspended') await ctx.resume();
      const handle = item.played ? await playLayered(ctx, item.played) : item.preview ? await playRecordedAudition(ctx, item)
        : item.multiSamples ? await playSampleAudition(ctx, item) : await playRealSynthAudition(ctx, item);
      if (run !== sound.current.run) return handle.stop(); // another sound was chosen meanwhile
      sound.current.stop = handle.stop;
      sound.current.timer = setTimeout(() => setPlaying(null), handle.durationMs);
    } catch (error) {
      console.warn('[InstrumentPicker] Preview failed:', error);
      if (run === sound.current.run) setPlaying(null);
    }
  }, [playing, stop, markTried]);

  const add = useCallback((item, as) => {
    stop();
    markTried(item.key);
    if (replacing) onSelectInstrument(item.make(item.name), as?.trim() || replacing.name);
    else onSelectInstrument(item.make(as?.trim() || item.name));
  }, [stop, onSelectInstrument, markTried, replacing]);
  const addText = replacing ? t('picker.replace') : isTr ? 'Ekle' : 'Add';
  const title = replacing ? t('picker.replaceTitle', { name: replacing.name }) : t('picker.title');

  const list = useRef(null);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selectedKey]);

  const onKeyDown = (e) => {
    e.stopPropagation(); // the studio's own shortcuts stay quiet behind this window
    if (e.key === 'Escape') return onClose();
    const { tagName, dataset } = e.target;
    if (!selected || (tagName === 'BUTTON' && dataset.role !== 'sound')) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      add(selected, name);
    } else if (e.key === ' ' && tagName !== 'INPUT') {
      e.preventDefault();
      listen(selected);
    } else if (e.key.startsWith('Arrow') && dataset.role !== 'name' && !(tagName === 'INPUT' && /Left|Right/.test(e.key))) {
      e.preventDefault();
      const columns = getComputedStyle(list.current).gridTemplateColumns.split(' ').length;
      const move = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[e.key];
      const next = visible[visible.indexOf(selected) + move];
      if (next) setSelectedKey(next.key);
    }
  };

  return (
    <div className="instrument-picker__backdrop" onClick={onClose} onKeyDown={onKeyDown}>
      <div className="instrument-picker" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header className="instrument-picker__header">
          <h2>{title}</h2>
          <label className="instrument-picker__search">
            <Search size={14} />
            <input autoFocus type="text" value={query} placeholder={t('picker.search')} aria-label={t('picker.search')} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <button type="button" className="instrument-picker__close" title={t('plate.close')} onClick={onClose}><X size={16} /></button>
        </header>

        <nav className="instrument-picker__rail">
          {groups.map((g) => (
            <button key={g} type="button" aria-pressed={!query && group === g} onClick={() => { setGroup(g); setQuery(''); }}>
              <InstrumentIcon kind={GROUPS[g].icon} />{isTr ? GROUPS[g].tr : GROUPS[g].en}
              {g !== 'all' && items.some((i) => i.group === g && isNew(i.key, i.added)) && <NewMark dot />}
            </button>
          ))}
          {!replacing && (
            <button type="button" className="instrument-picker__ai" onClick={() => { onClose(); usePanelsStore.getState().togglePanel('ai-instrument'); }}>
              <InstrumentIcon kind="wave" />{isTr ? 'Yapay zekâ ile üret' : 'Create with AI'}
            </button>
          )}
        </nav>

        <div className="instrument-picker__sounds">
          {visible.length ? (
            <div ref={list} className="instrument-picker__grid" role="listbox" aria-label={title}>
              {visible.map((item) => (
                <div key={item.key} className="instrument-picker__item" role="option" aria-selected={selected === item} data-playing={playing === item.key || undefined} title={item.made && `${item.name}: ${item.made}`}>
                  <button type="button" data-role="sound" onClick={() => { setSelectedKey(item.key); listen(item); }} onDoubleClick={() => add(item)}>
                    <InstrumentIcon kind={item.icon} of={item} color={item.color} size={28} />
                    <span><span>{item.name}</span>{item.made && <small>{item.made}</small>}</span>
                  </button>
                  {isNew(item.key, item.added) && <NewMark />}
                  <button type="button" className="instrument-picker__plus" tabIndex={-1} title={addText} onClick={() => add(item)}>{replacing ? <ArrowLeftRight size={15} /> : <Plus size={15} />}</button>
                </div>
              ))}
            </div>
          ) : <p>{t('picker.noMatch')} “{query}”</p>}
        </div>

        <footer className="instrument-picker__footer">
          {selected && (
            <>
              <InstrumentIcon kind={selected.icon} of={selected} color={selected.color} size={28} />
              <input data-role="name" type="text" value={name} aria-label={isTr ? 'Kanal adı' : 'Channel name'} title={isTr ? 'Kanal adı' : 'Channel name'} onChange={(e) => setName(e.target.value)} />
              <button type="button" className="instrument-picker__add" onClick={() => add(selected, name)}>{addText}</button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
