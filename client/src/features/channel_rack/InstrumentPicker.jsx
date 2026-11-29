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
  CATEGORY_INFO,
  SAMPLER_PRESETS,
  MULTI_SAMPLER_PRESETS,
  VA_SYNTH_PRESETS,
  ZENITH_SYNTH_PRESETS,
  createInstrumentFromPreset,
} from '@/config/instrumentCategories';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useLocale } from '@/store/useLocaleStore';
import { INSTRUMENT_CATEGORY_ICONS, BRAND_ASSETS } from '@/config/brandAssets';
import './InstrumentPicker.css';

const ALL_CATEGORY = 'all';

const CATEGORY_PRESET_MAP = {
  [INSTRUMENT_CATEGORIES.SAMPLER]: SAMPLER_PRESETS,
  [INSTRUMENT_CATEGORIES.MULTI_SAMPLER]: MULTI_SAMPLER_PRESETS,
  [INSTRUMENT_CATEGORIES.VA_SYNTH]: VA_SYNTH_PRESETS,
  [INSTRUMENT_CATEGORIES.ZENITH_SYNTH]: ZENITH_SYNTH_PRESETS,
};

const GROUP_LABELS = {
  drums: { en: 'Drums', tr: 'Davul' },
  acoustic: { en: 'Acoustic', tr: 'Akustik' },
  keys: { en: 'Keys', tr: 'Tuşlular' },
  bass: { en: 'Bass', tr: 'Bas' },
  lead: { en: 'Lead', tr: 'Lead' },
  pad: { en: 'Pad', tr: 'Pad' },
  fx: { en: 'FX', tr: 'Efekt' },
  other: { en: 'Other', tr: 'Diğer' },
};

const ENGINE_META = {
  [INSTRUMENT_CATEGORIES.SAMPLER]: {
    en: 'Sampler',
    tr: 'Sampler',
    subEn: 'Drums & one-shots',
    subTr: 'Davul ve tek vuruşlar',
  },
  [INSTRUMENT_CATEGORIES.MULTI_SAMPLER]: {
    en: 'Multi-Sampler',
    tr: 'Multi-Sampler',
    subEn: 'Pianos & acoustic kits',
    subTr: 'Piyano ve akustik setler',
  },
  [INSTRUMENT_CATEGORIES.VA_SYNTH]: {
    en: 'VA Synth',
    tr: 'VA Synth',
    subEn: 'Virtual analog engine',
    subTr: 'Sanal analog motor',
  },
  [INSTRUMENT_CATEGORIES.ZENITH_SYNTH]: {
    en: 'Zenith Synth',
    tr: 'Zenith Synth',
    subEn: '4-osc flagship synth',
    subTr: '4-osilatörlü stüdyo synth',
  },
  [INSTRUMENT_CATEGORIES.AI_INSTRUMENT]: {
    en: 'AI Instrument',
    tr: 'AI Enstrüman',
    subEn: 'Text-to-audio generator',
    subTr: 'Metinden ses üretici',
  },
};

/**
 * Lightweight instant synth audition for VA/Zenith presets so every item in the browser
 * has immediate audio feedback before adding to the Channel Rack.
 */
function playSynthPreviewTone(ctx, item) {
  const now = ctx.currentTime;
  const group = item.groupKey;
  const master = ctx.createGain();
  const filter = ctx.createBiquadFilter();

  let freq = 261.63; // C4
  let wave = 'sawtooth';
  let cutoff = 2600;
  let duration = 0.65;
  let attack = 0.015;

  if (group === 'bass') {
    freq = 65.41; // C2
    wave = item.preset.id.includes('sub') || item.preset.id.includes('808') ? 'sine' : 'sawtooth';
    cutoff = 620;
    duration = 0.75;
  } else if (group === 'pad') {
    freq = 220; // A3
    wave = 'triangle';
    cutoff = 1600;
    attack = 0.14;
    duration = 1.05;
  } else if (group === 'keys') {
    freq = 329.63; // E4
    wave = 'triangle';
    cutoff = 3200;
    duration = 0.7;
  } else if (group === 'fx') {
    freq = 180;
    wave = 'sawtooth';
    cutoff = 4000;
    duration = 0.8;
  } else {
    freq = 392.0; // G4
    wave = 'sawtooth';
    cutoff = 3400;
  }

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(cutoff, now);
  filter.Q.setValueAtTime(group === 'bass' ? 2.5 : 1.4, now);

  master.gain.setValueAtTime(0.0001, now);
  master.gain.linearRampToValueAtTime(0.22, now + attack);
  master.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  const osc1 = ctx.createOscillator();
  const osc2 = ctx.createOscillator();
  osc1.type = wave;
  osc2.type = group === 'bass' ? 'triangle' : wave;
  osc1.frequency.setValueAtTime(freq, now);
  osc2.frequency.setValueAtTime(freq * (group === 'pad' ? 1.5 : 1.004), now);

  if (group === 'fx') {
    osc1.frequency.exponentialRampToValueAtTime(freq * 4, now + duration);
    osc2.frequency.exponentialRampToValueAtTime(freq * 3.5, now + duration);
  }

  osc1.connect(filter);
  osc2.connect(filter);
  filter.connect(master);
  master.connect(ctx.destination);

  osc1.start(now);
  osc2.start(now);
  osc1.stop(now + duration + 0.04);
  osc2.stop(now + duration + 0.04);

  return {
    stop: () => {
      try {
        osc1.stop();
        osc2.stop();
        master.disconnect();
      } catch { /* ignore */ }
    },
    durationMs: duration * 1000,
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
    Object.values(INSTRUMENT_CATEGORIES).forEach((cat) => {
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

        // Determine sample URL for Sampler or Multi-Sampler (C4 preferred)
        let sampleUrl = item.preset.url || null;
        if (!sampleUrl && Array.isArray(item.preset.multiSamples) && item.preset.multiSamples.length > 0) {
          const c4 = item.preset.multiSamples.find((s) => s.note === 'C4') || item.preset.multiSamples[Math.floor(item.preset.multiSamples.length / 2)];
          sampleUrl = c4?.url || null;
        }

        if (sampleUrl) {
          const response = await fetch(sampleUrl);
          const arrayBuffer = await response.arrayBuffer();
          const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
          const source = ctx.createBufferSource();
          source.buffer = audioBuffer;
          const gainNode = ctx.createGain();
          gainNode.gain.value = 0.72;
          source.connect(gainNode);
          gainNode.connect(ctx.destination);
          source.onended = () => {
            setPreviewingKey((curr) => (curr === item.key ? null : curr));
            previewStopRef.current = null;
          };
          source.start(0);
          previewStopRef.current = () => {
            try { source.stop(); } catch { /* ignore */ }
          };
        } else {
          // Synthesized preview tone for VA Synth & Zenith Synth presets
          const handle = playSynthPreviewTone(ctx, item);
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
                  ? `${allItems.length} hazır ses • 5 ses motoru`
                  : `${allItems.length} factory presets • 5 sound engines`}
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

            {Object.values(INSTRUMENT_CATEGORIES).map((category) => {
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
