import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  X,
  Search,
  Play,
  Square,
  Plus,
  Sparkles,
  AudioWaveform,
  Wand2,
  Layers,
  LayoutGrid,
  Volume2,
} from 'lucide-react';
import {
  INSTRUMENT_CATEGORIES,
  PICKER_CATEGORIES,
  CATEGORY_INFO,
  MULTI_SAMPLER_PRESETS,
  VA_SYNTH_PRESETS,
  ZENITH_SYNTH_PRESETS,
  createInstrumentFromPreset,
} from '@/config/instrumentCategories';
import { ZenithSynth } from '@/lib/audio/synth/ZenithSynth';
import { VASynth } from '@/lib/audio/synth/VASynth';
import { SynthMasterFX } from '@/lib/audio/synth/SynthMasterFX';
import { getZenithPreset } from '@/lib/audio/synth/zenithPresets';
import { getPreset } from '@/lib/audio/synth/presets';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useLocale } from '@/store/useLocaleStore';
import { INSTRUMENT_CATEGORY_ICONS, BRAND_ASSETS } from '@/config/brandAssets';
import './InstrumentPicker.css';

const ALL_CATEGORY = 'all';

const CATEGORY_PRESET_MAP = {
  [INSTRUMENT_CATEGORIES.ZENITH_SYNTH]: ZENITH_SYNTH_PRESETS,
  [INSTRUMENT_CATEGORIES.MULTI_SAMPLER]: MULTI_SAMPLER_PRESETS,
  [INSTRUMENT_CATEGORIES.VA_SYNTH]: VA_SYNTH_PRESETS,
};

const GROUP_LABELS = {
  acoustic: { en: 'Acoustic & Sampled', tr: 'Akustik & Sample' },
  keys: { en: 'Keys & Bells', tr: 'Tuşlu & Çan' },
  pluck: { en: 'Plucks & Arps', tr: 'Pluck & Arp' },
  lead: { en: 'Leads', tr: 'Lead' },
  pad: { en: 'Pads & Choirs', tr: 'Pad & Koro' },
  bass: { en: 'Bass & 808', tr: 'Bas & 808' },
  fx: { en: 'FX', tr: 'Efekt' },
};

const ENGINE_META = {
  [INSTRUMENT_CATEGORIES.ZENITH_SYNTH]: {
    en: 'DAWG Nova',
    tr: 'DAWG Nova',
    subEn: 'Wavetable, FM & Stereo FX',
    subTr: 'Wavetable, FM ve Stereo FX',
  },
  [INSTRUMENT_CATEGORIES.MULTI_SAMPLER]: {
    en: 'Studio Sampler',
    tr: 'Stüdyo Sampler',
    subEn: 'Multi-sampled acoustic kits',
    subTr: 'Çoklu örnekli akustik setler',
  },
  [INSTRUMENT_CATEGORIES.VA_SYNTH]: {
    en: 'DAWG Volt',
    tr: 'DAWG Volt',
    subEn: 'Classic analog mono/poly',
    subTr: 'Klasik analog mono/poli',
  },
  [INSTRUMENT_CATEGORIES.AI_INSTRUMENT]: {
    en: 'AI Instrument',
    tr: 'AI Enstrüman',
    subEn: 'Text-to-audio generator',
    subTr: 'Metinden ses üretici',
  },
};

/**
 * REAL Preset Audition Engine:
 * Renders the ACTUAL preset through DAWG Nova (ZenithSynth) or DAWG Volt (VASynth)
 * + SynthMasterFX using a musical phrase matched to the preset's role
 * (lush chord for Keys/Pads, sparkling arp for Plucks, melodic riff for Leads, punchy groove for Bass).
 */
function playRealSynthAudition(ctx, item) {
  const isNova = item.category === INSTRUMENT_CATEGORIES.ZENITH_SYNTH;
  const preset = isNova
    ? getZenithPreset(item.preset.presetName)
    : getPreset(item.preset.presetName);

  if (!preset) {
    return { stop: () => {}, durationMs: 400 };
  }

  const now = ctx.currentTime + 0.015;
  const group = item.groupKey;
  const fx = new SynthMasterFX(ctx);
  const outGain = ctx.createGain();
  outGain.gain.setValueAtTime(0.62, now);
  fx.output.connect(outGain);
  outGain.connect(ctx.destination);
  fx.update(preset);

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
        monoVoice = isNova ? new ZenithSynth(ctx) : new VASynth(ctx);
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
      const voice = isNova ? new ZenithSynth(ctx) : new VASynth(ctx);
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

export default function InstrumentPicker({ onSelectInstrument, onClose }) {
  const { locale, t } = useLocale();
  const isTr = locale === 'tr';

  const [selectedCategory, setSelectedCategory] = useState(ALL_CATEGORY);
  const [selectedGroup, setSelectedGroup] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedItemKey, setSelectedItemKey] = useState(null);
  const [customName, setCustomName] = useState('');
  const [previewingKey, setPreviewingKey] = useState(null);

  const searchInputRef = useRef(null);
  const audioContextRef = useRef(null);
  const previewStopRef = useRef(null);
  const previewTimerRef = useRef(null);

  const togglePanel = usePanelsStore((state) => state.togglePanel);

  // Build flat catalog of all presets across all engines
  const allItems = useMemo(() => {
    const items = [];
    Object.entries(CATEGORY_PRESET_MAP).forEach(([category, groups]) => {
      Object.entries(groups).forEach(([groupKey, group]) => {
        (group.presets || []).forEach((preset) => {
          items.push({
            key: `${category}:${groupKey}:${preset.id}`,
            category,
            groupKey,
            groupName: group.name,
            preset,
            iconSrc: INSTRUMENT_CATEGORY_ICONS[category],
          });
        });
      });
    });
    return items;
  }, []);

  // Category counts for left rail badges
  const categoryCounts = useMemo(() => {
    const counts = { [ALL_CATEGORY]: allItems.length };
    PICKER_CATEGORIES.forEach((cat) => {
      counts[cat] = allItems.filter((item) => item.category === cat).length;
    });
    return counts;
  }, [allItems]);

  // Available sub-category tags for current engine
  const availableGroups = useMemo(() => {
    const pool =
      selectedCategory === ALL_CATEGORY
        ? allItems
        : allItems.filter((item) => item.category === selectedCategory);
    const seen = new Set();
    const list = [];
    pool.forEach((item) => {
      if (!seen.has(item.groupKey)) {
        seen.add(item.groupKey);
        list.push(item.groupKey);
      }
    });
    return list;
  }, [allItems, selectedCategory]);

  // Reset group filter if not present in newly chosen engine
  useEffect(() => {
    if (selectedGroup !== 'all' && !availableGroups.includes(selectedGroup)) {
      setSelectedGroup('all');
    }
  }, [availableGroups, selectedGroup]);

  // Filtered items (global search when query is active!)
  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allItems.filter((item) => {
      // When searching, search across ALL engines unless user explicitly picked AI tab
      if (!q && selectedCategory !== ALL_CATEGORY && item.category !== selectedCategory) {
        return false;
      }
      if (q && selectedCategory !== ALL_CATEGORY && selectedCategory !== INSTRUMENT_CATEGORIES.AI_INSTRUMENT && item.category !== selectedCategory) {
        return false;
      }
      if (selectedGroup !== 'all' && item.groupKey !== selectedGroup) {
        return false;
      }
      if (!q) return true;
      const engineName = (ENGINE_META[item.category]?.en || '').toLowerCase();
      const groupTr = (GROUP_LABELS[item.groupKey]?.tr || '').toLowerCase();
      return (
        item.preset.name.toLowerCase().includes(q) ||
        item.preset.id.toLowerCase().includes(q) ||
        item.groupName.toLowerCase().includes(q) ||
        groupTr.includes(q) ||
        engineName.includes(q)
      );
    });
  }, [allItems, selectedCategory, selectedGroup, searchQuery]);

  // Keep a valid selected item for bottom bar & keyboard Enter
  const selectedItem = useMemo(() => {
    if (!visibleItems.length) return null;
    return visibleItems.find((i) => i.key === selectedItemKey) || visibleItems[0];
  }, [visibleItems, selectedItemKey]);

  useEffect(() => {
    if (selectedItem) {
      setCustomName(selectedItem.preset.name);
    } else {
      setCustomName('');
    }
  }, [selectedItem?.key]);

  // Focus search input on open
  useEffect(() => {
    searchInputRef.current?.focus();
  }, []);

  const stopPreview = useCallback(() => {
    if (previewTimerRef.current) {
      clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    if (previewStopRef.current) {
      try {
        previewStopRef.current();
      } catch { /* ignore */ }
      previewStopRef.current = null;
    }
    setPreviewingKey(null);
  }, []);

  useEffect(() => () => stopPreview(), [stopPreview]);

  const handlePreviewItem = useCallback(
    async (item, e) => {
      if (e) e.stopPropagation();
      if (!item) return;

      if (previewingKey === item.key) {
        stopPreview();
        return;
      }

      stopPreview();
      setPreviewingKey(item.key);

      try {
        if (!audioContextRef.current) {
          audioContextRef.current = new (window.AudioContext || window.webkitAudioContext)();
        }
        const ctx = audioContextRef.current;
        if (ctx.state === 'suspended') await ctx.resume();

        // Multi-Sampler audition: strum a warm C4-Eb4-G4 triad using real multi-sample buffers
        if (Array.isArray(item.preset.multiSamples) && item.preset.multiSamples.length > 0) {
          const c4 = item.preset.multiSamples.find((s) => s.note === 'C4')
            || item.preset.multiSamples[Math.floor(item.preset.multiSamples.length / 2)];
          if (c4?.url) {
            const response = await fetch(c4.url);
            const arrayBuffer = await response.arrayBuffer();
            const audioBuffer = await ctx.decodeAudioData(arrayBuffer);

            const now = ctx.currentTime + 0.015;
            const intervals = [0, 3, 7, 10]; // Cmin7 chord
            const sources = [];
            const masterGain = ctx.createGain();
            masterGain.gain.setValueAtTime(0.45, now);
            masterGain.connect(ctx.destination);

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
            previewStopRef.current = () => {
              sources.forEach((s) => { try { s.stop(); } catch { /* ignore */ } });
              try { masterGain.disconnect(); } catch { /* ignore */ }
            };
            previewTimerRef.current = setTimeout(() => {
              setPreviewingKey((curr) => (curr === item.key ? null : curr));
              previewStopRef.current = null;
            }, durationMs);
          }
        } else {
          // Real engine audition for DAWG Nova & DAWG Volt presets (actual wavetables, FM, transients & Stereo FX!)
          const handle = playRealSynthAudition(ctx, item);
          previewStopRef.current = handle.stop;
          previewTimerRef.current = setTimeout(() => {
            setPreviewingKey((curr) => (curr === item.key ? null : curr));
            previewStopRef.current = null;
          }, handle.durationMs);
        }
      } catch (err) {
        console.warn('[InstrumentPicker] Preview failed:', err);
        setPreviewingKey(null);
      }
    },
    [previewingKey, stopPreview]
  );

  const handleAddItem = useCallback(
    (item, overrideName = null) => {
      if (!item) return;
      stopPreview();
      const trimmed = typeof overrideName === 'string' ? overrideName.trim() : '';
      const instrument = createInstrumentFromPreset(item.category, item.preset, {
        customName: trimmed || item.preset.name,
      });
      onSelectInstrument(instrument);
    },
    [stopPreview, onSelectInstrument]
  );

  // Keyboard navigation (Arrows, Enter, Space preview, ESC close)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }

      const activeTag = document.activeElement?.tagName;
      const isCustomNameFocused = document.activeElement?.dataset?.role === 'custom-name';

      if (e.key === 'Enter' && selectedItem) {
        e.preventDefault();
        handleAddItem(selectedItem, customName);
        return;
      }

      if (e.key === ' ' && activeTag !== 'INPUT' && selectedItem) {
        e.preventDefault();
        handlePreviewItem(selectedItem);
        return;
      }

      if (!isCustomNameFocused && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        if (!visibleItems.length) return;
        const currIdx = visibleItems.findIndex((i) => i.key === selectedItem?.key);
        const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
        const nextIdx = (currIdx + delta + visibleItems.length) % visibleItems.length;
        const nextItem = visibleItems[nextIdx];
        if (nextItem) {
          e.preventDefault();
          setSelectedItemKey(nextItem.key);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, selectedItem, customName, visibleItems, handleAddItem, handlePreviewItem]);

  const isAiView = selectedCategory === INSTRUMENT_CATEGORIES.AI_INSTRUMENT;

  return (
    <div className="instrument-picker__backdrop" onClick={onClose}>
      <div className="instrument-picker" onClick={(e) => e.stopPropagation()}>
        {/* Top Studio Header + Global Search */}
        <div className="instrument-picker__header">
          <div className="instrument-picker__header-brand">
            <img
              src={BRAND_ASSETS.icon64}
              alt="DAWG"
              width={26}
              height={26}
              className="instrument-picker__brand-icon"
            />
            <div>
              <h3>{t('picker.title')}</h3>
              <span className="instrument-picker__subtitle">
                {isTr
                  ? `${allItems.length} stüdyo enstrümanı • ${PICKER_CATEGORIES.length} motor (davullar Dosya Tarayıcısında)`
                  : `${allItems.length} studio instruments • ${PICKER_CATEGORIES.length} engines (drums live in File Browser)`}
              </span>
            </div>
          </div>

          <div className="instrument-picker__search">
            <Search size={14} className="instrument-picker__search-icon" />
            <input
              ref={searchInputRef}
              type="text"
              placeholder={t('picker.search')}
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (selectedCategory === INSTRUMENT_CATEGORIES.AI_INSTRUMENT && e.target.value.trim()) {
                  setSelectedCategory(ALL_CATEGORY);
                }
              }}
              className="instrument-picker__search-input"
            />
            {searchQuery && (
              <button
                type="button"
                className="instrument-picker__search-clear"
                onClick={() => setSearchQuery('')}
              >
                <X size={13} />
              </button>
            )}
          </div>

          <button
            type="button"
            className="instrument-picker__close"
            onClick={onClose}
            title="ESC"
          >
            <X size={18} />
          </button>
        </div>

        {/* 2-Column Studio Body */}
        <div className="instrument-picker__body">
          {/* Left Engine Rail */}
          <aside className="instrument-picker__rail">
            <button
              type="button"
              className={`instrument-picker__engine ${selectedCategory === ALL_CATEGORY ? 'active' : ''}`}
              onClick={() => setSelectedCategory(ALL_CATEGORY)}
            >
              <div className="instrument-picker__engine-all-icon">
                <LayoutGrid size={17} />
              </div>
              <div className="instrument-picker__engine-info">
                <div className="instrument-picker__engine-name">
                  {isTr ? 'Tüm Motorlar' : 'All Engines'}
                </div>
                <div className="instrument-picker__engine-desc">
                  {isTr ? 'Bütün hazır sesler' : 'Browse full catalog'}
                </div>
              </div>
              <span className="instrument-picker__engine-count">{categoryCounts[ALL_CATEGORY]}</span>
            </button>

            <div className="instrument-picker__rail-divider" />

            {PICKER_CATEGORIES.map((category) => {
              const meta = ENGINE_META[category] || { en: CATEGORY_INFO[category]?.name, tr: CATEGORY_INFO[category]?.name };
              const isActive = category === selectedCategory;
              const iconSrc = INSTRUMENT_CATEGORY_ICONS[category];
              const isAi = category === INSTRUMENT_CATEGORIES.AI_INSTRUMENT;

              return (
                <button
                  key={category}
                  type="button"
                  className={`instrument-picker__engine ${isActive ? 'active' : ''}`}
                  onClick={() => setSelectedCategory(category)}
                >
                  <img
                    src={iconSrc}
                    alt={meta.en}
                    width={34}
                    height={34}
                    className="instrument-picker__engine-badge"
                  />
                  <div className="instrument-picker__engine-info">
                    <div className="instrument-picker__engine-name">
                      {isTr ? meta.tr : meta.en}
                    </div>
                    <div className="instrument-picker__engine-desc">
                      {isTr ? meta.subTr : meta.subEn}
                    </div>
                  </div>
                  <span className={`instrument-picker__engine-count ${isAi ? 'is-ai' : ''}`}>
                    {isAi ? 'AI' : categoryCounts[category]}
                  </span>
                </button>
              );
            })}
          </aside>

          {/* Right Main Browser */}
          <main className="instrument-picker__main">
            {isAiView ? (
              <div className="instrument-picker__ai-section">
                <div className="instrument-picker__ai-header">
                  <img
                    src={INSTRUMENT_CATEGORY_ICONS.aiInstrument}
                    alt="AI Instrument"
                    width={56}
                    height={56}
                    className="instrument-picker__ai-badge"
                  />
                  <div className="instrument-picker__ai-info">
                    <h3>{isTr ? 'AI Enstrüman Üreticisi' : 'AI Instrument Generator'}</h3>
                    <p>
                      {isTr
                        ? 'İstediğin sesi metinle tarif et, DAWG senin için özgün enstrüman ve sample üretsin.'
                        : 'Describe any texture or instrument in words and generate studio-ready playable audio.'}
                    </p>
                  </div>
                </div>

                <div className="instrument-picker__ai-features">
                  <div className="instrument-picker__ai-feature">
                    <span className="instrument-picker__ai-feature-icon"><AudioWaveform size={18} /></span>
                    <div>
                      <strong>{isTr ? 'Metinden Sese (Text-to-Audio)' : 'Text-to-Audio'}</strong>
                      <p>{isTr ? 'Ton, karakter ve atmosferi yaz, anında üret' : 'Describe timbre and mood to synthesize custom audio'}</p>
                    </div>
                  </div>
                  <div className="instrument-picker__ai-feature">
                    <span className="instrument-picker__ai-feature-icon"><Wand2 size={18} /></span>
                    <div>
                      <strong>{isTr ? 'Akıllı Öneriler' : 'Smart Suggestions'}</strong>
                      <p>{isTr ? 'Projenin türüne ve temposuna uygun ses önerileri' : 'Context-aware instrument ideas for your session'}</p>
                    </div>
                  </div>
                  <div className="instrument-picker__ai-feature">
                    <span className="instrument-picker__ai-feature-icon"><Layers size={18} /></span>
                    <div>
                      <strong>{isTr ? 'Anında Kanal Rafına Ekle' : 'Instant Channel Rack Ready'}</strong>
                      <p>{isTr ? 'Üretilen ses doğrudan çalınabilir enstrüman olur' : 'Load generated sounds straight into your beat'}</p>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  className="instrument-picker__ai-button"
                  onClick={() => {
                    onClose();
                    togglePanel('ai-instrument');
                  }}
                >
                  <Sparkles size={15} />
                  <span>{t('picker.openAi')}</span>
                </button>
              </div>
            ) : (
              <>
                {/* Sub-category Tag Filter Chips */}
                {availableGroups.length > 1 && (
                  <div className="instrument-picker__tags">
                    <button
                      type="button"
                      className={`instrument-picker__tag ${selectedGroup === 'all' ? 'active' : ''}`}
                      onClick={() => setSelectedGroup('all')}
                    >
                      {isTr ? 'Tümü' : 'All'}
                    </button>
                    {availableGroups.map((gk) => (
                      <button
                        key={gk}
                        type="button"
                        className={`instrument-picker__tag ${selectedGroup === gk ? 'active' : ''}`}
                        onClick={() => setSelectedGroup(gk)}
                      >
                        {isTr ? GROUP_LABELS[gk]?.tr || gk : GROUP_LABELS[gk]?.en || gk}
                      </button>
                    ))}
                  </div>
                )}

                {/* Visual Preset Cards Grid */}
                <div className="instrument-picker__presets">
                  {visibleItems.length === 0 ? (
                    <div className="instrument-picker__empty">
                      <p>{t('picker.noMatch')} "{searchQuery}"</p>
                      {selectedCategory !== ALL_CATEGORY && (
                        <button
                          type="button"
                          className="instrument-picker__empty-btn"
                          onClick={() => setSelectedCategory(ALL_CATEGORY)}
                        >
                          {isTr ? 'Tüm motorlarda ara' : 'Search all engines'}
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="instrument-picker__grid">
                      {visibleItems.map((item) => {
                        const isSelected = selectedItem?.key === item.key;
                        const isPreviewing = previewingKey === item.key;
                        const engineLabel = isTr
                          ? ENGINE_META[item.category]?.tr
                          : ENGINE_META[item.category]?.en;
                        const groupLabel = isTr
                          ? GROUP_LABELS[item.groupKey]?.tr || item.groupName
                          : GROUP_LABELS[item.groupKey]?.en || item.groupName;

                        return (
                          <div
                            key={item.key}
                            className={`instrument-picker__card ${isSelected ? 'selected' : ''} ${isPreviewing ? 'previewing' : ''}`}
                            style={{ '--card-accent': item.preset.color || 'var(--zenith-accent-cool)' }}
                            onClick={() => {
                              setSelectedItemKey(item.key);
                              handlePreviewItem(item);
                            }}
                            onDoubleClick={() => handleAddItem(item)}
                          >
                            <div className="instrument-picker__card-accent" />
                            <img
                              src={item.iconSrc}
                              alt={item.preset.name}
                              width={32}
                              height={32}
                              className="instrument-picker__card-badge"
                            />
                            <div className="instrument-picker__card-meta">
                              <div className="instrument-picker__card-name">{item.preset.name}</div>
                              <div className="instrument-picker__card-sub">
                                {engineLabel} • {groupLabel}
                              </div>
                            </div>
                            <div className="instrument-picker__card-actions">
                              <button
                                type="button"
                                className={`instrument-picker__card-btn ${isPreviewing ? 'active' : ''}`}
                                onClick={(e) => handlePreviewItem(item, e)}
                                title={isTr ? 'Ön Dinle' : 'Preview'}
                              >
                                {isPreviewing ? <Square size={11} /> : <Play size={11} />}
                              </button>
                              <button
                                type="button"
                                className="instrument-picker__card-btn instrument-picker__card-btn--add"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleAddItem(item);
                                }}
                                title={isTr ? 'Hemen Ekle' : 'Quick Add'}
                              >
                                <Plus size={13} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </main>
        </div>

        {/* Bottom Selection & Quick-Add Action Bar */}
        <div className="instrument-picker__footer">
          {!isAiView && selectedItem ? (
            <div className="instrument-picker__action-bar">
              <div className="instrument-picker__selected-info">
                <img
                  src={selectedItem.iconSrc}
                  alt={selectedItem.preset.name}
                  width={28}
                  height={28}
                  className="instrument-picker__selected-badge"
                />
                <input
                  type="text"
                  data-role="custom-name"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  className="instrument-picker__name-input"
                  placeholder={selectedItem.preset.name}
                  title={isTr ? 'Özel kanal adı belirle' : 'Custom channel name'}
                />
              </div>

              <div className="instrument-picker__action-btns">
                <button
                  type="button"
                  className={`instrument-picker__preview-cta ${previewingKey === selectedItem.key ? 'active' : ''}`}
                  onClick={() => handlePreviewItem(selectedItem)}
                >
                  <Volume2 size={14} />
                  <span>{previewingKey === selectedItem.key ? (isTr ? 'Durdur' : 'Stop') : (isTr ? 'Dinle' : 'Audition')}</span>
                </button>
                <button
                  type="button"
                  className="instrument-picker__add-cta"
                  onClick={() => handleAddItem(selectedItem, customName)}
                >
                  <Plus size={15} />
                  <span>{isTr ? 'Enstrümanı Ekle' : 'Add Instrument'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="instrument-picker__hint">{t('picker.hint')}</div>
          )}
        </div>
      </div>
    </div>
  );
}
