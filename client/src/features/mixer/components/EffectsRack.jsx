/**
 * EFFECTS RACK v3 — Serene Matte Hardware Chain & Picker
 *
 * Key fixes & UX upgrades:
 * - Drag-to-reorder bound ONLY to the GripVertical handle (never hijacks Mix slider!)
 * - Clean full-body Effect Picker view (no double-scrollbar squishing)
 * - Single-row horizontal category tabs (clean labels, no "Series" clutter)
 * - Compact borderless matte cards with full plugin names & inline Mix slider
 * - Interactive Output Routing selector (Master / Bus / Track)
 */

import React, { useState, useRef, useMemo, useEffect } from 'react';
import { useMixerStore } from '@/store/useMixerStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useLocale } from '@/store/useLocaleStore';
import { pluginRegistry } from '@/config/pluginConfig';
import { getPluginBrand, getCategoryColors } from '@/components/plugins/PluginDesignSystem';
import { getEffectIconSrc, BRAND_ASSETS } from '@/config/brandAssets';
import { useDrag, useDrop } from 'react-dnd';
import {
  Plus,
  Trash2,
  Power,
  GripVertical,
  Search,
  X,
} from 'lucide-react';
import './EffectsRack.css';

const DND_TYPE = 'MIXER_EFFECT';

const formatShortCategory = (rawName = '') =>
  rawName.replace(/\s+series$/i, '').trim() || rawName;

// ============================================================================
// SORTABLE EFFECT ITEM (Drag bound strictly to handle — Mix slider is free!)
// ============================================================================

const SortableEffectItem = ({ effect, track, index, moveEffect }) => {
  const cardRef = useRef(null);
  const dragHandleRef = useRef(null);

  const handleMixerEffectRemove = useMixerStore(state => state.handleMixerEffectRemove);
  const handleMixerEffectChange = useMixerStore(state => state.handleMixerEffectChange);
  const handleMixerEffectToggle = useMixerStore(state => state.handleMixerEffectToggle);

  const [{ isDragging }, drag, preview] = useDrag({
    type: DND_TYPE,
    item: { id: effect.id, index },
    collect: (monitor) => ({
      isDragging: monitor.isDragging(),
    }),
  });

  const [, drop] = useDrop({
    accept: DND_TYPE,
    hover(item, monitor) {
      if (!cardRef.current) return;
      const dragIndex = item.index;
      const hoverIndex = index;
      if (dragIndex === hoverIndex) return;

      const hoverBoundingRect = cardRef.current.getBoundingClientRect();
      const hoverMiddleY = (hoverBoundingRect.bottom - hoverBoundingRect.top) / 2;
      const clientOffset = monitor.getClientOffset();
      if (!clientOffset) return;
      const hoverClientY = clientOffset.y - hoverBoundingRect.top;

      if (dragIndex < hoverIndex && hoverClientY < hoverMiddleY) return;
      if (dragIndex > hoverIndex && hoverClientY > hoverMiddleY) return;

      moveEffect(dragIndex, hoverIndex);
      item.index = hoverIndex;
    },
  });

  // Only the drag handle initiates drag; card receives drop & preview
  drag(dragHandleRef);
  preview(drop(cardRef));

  const brand = getPluginBrand(effect.type);
  const iconSrc = getEffectIconSrc(effect.type);
  const mix = effect.settings?.wet !== undefined ? effect.settings.wet : 1.0;
  const mixPercent = Math.round(mix * 100);
  const isEnabled = !effect.bypass;

  const handleWetDryChange = (value) => {
    handleMixerEffectChange(track.id, effect.id, 'wet', value);
  };

  return (
    <div
      ref={cardRef}
      className={`effects-rack__item ${effect.bypass ? 'effects-rack__item--disabled' : ''} ${isDragging ? 'effects-rack__item--dragging' : ''}`}
    >
      {/* Top Row: Handle · Icon · Full Name · Power · Delete */}
      <div className="effects-rack__item-header">
        <div
          ref={dragHandleRef}
          className="effects-rack__drag-handle"
          title="Sıralamak için sürükle"
        >
          <GripVertical size={12} />
        </div>

        <button
          type="button"
          className="effects-rack__item-info"
          onClick={() => usePanelsStore.getState().togglePluginPanel(effect, track)}
          title={`${brand.brandName} (${brand.modelCode}) — Düzenlemek için tıkla`}
        >
          <img
            src={iconSrc}
            alt={brand.brandName}
            width={20}
            height={20}
            className="effects-rack__item-badge"
          />
          <span className="effects-rack__item-name">{brand.brandName}</span>
        </button>

        <div className="effects-rack__item-controls">
          <button
            type="button"
            className={`effects-rack__power-btn ${isEnabled ? 'active' : ''}`}
            onClick={() => handleMixerEffectToggle(track.id, effect.id)}
            title={isEnabled ? 'Bypass et' : 'Etkinleştir'}
          >
            <Power size={12} />
          </button>

          <button
            type="button"
            className="effects-rack__delete-btn"
            onClick={() => handleMixerEffectRemove(track.id, effect.id)}
            title="Efekti kaldır"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      {/* Inline Mix Row — completely isolated from drag-and-drop */}
      <div
        className="effects-rack__mix-row"
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <span className="effects-rack__mix-label">Mix</span>
        <input
          type="range"
          min="0"
          max="1"
          step="0.01"
          value={mix}
          draggable={false}
          onDragStart={(e) => e.preventDefault()}
          onChange={(e) => handleWetDryChange(parseFloat(e.target.value))}
          className="effects-rack__mix-slider"
          style={{ '--mix-pct': `${mixPercent}%` }}
          aria-label={`${brand.brandName} Mix`}
        />
        <span className="effects-rack__mix-value">{mixPercent}%</span>
      </div>
    </div>
  );
};

// ============================================================================
// MAIN EFFECTS RACK
// ============================================================================

export const EffectsRack = ({ track }) => {
  const { t } = useLocale();
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');

  const handleMixerEffectAdd = useMixerStore(state => state.handleMixerEffectAdd);
  const reorderEffect = useMixerStore(state => state.reorderEffect);
  const routeToTrack = useMixerStore(state => state.routeToTrack);
  const mixerTracks = useMixerStore(state => state.mixerTracks);

  // Escape key closes picker cleanly
  useEffect(() => {
    if (!showAddMenu) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setShowAddMenu(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showAddMenu]);

  const outputTargets = useMemo(() => {
    if (!track || track.type === 'master') return [];
    const master = mixerTracks.filter(tr => tr.type === 'master');
    const buses = mixerTracks.filter(tr => tr.type === 'bus' && tr.id !== track.id);
    const tracks = mixerTracks.filter(tr => tr.type === 'track' && tr.id !== track.id);
    return [...master, ...buses, ...tracks];
  }, [mixerTracks, track]);

  const availableEffects = useMemo(() => (
    Object.keys(pluginRegistry).map(key => {
      const brand = getPluginBrand(key);
      const catColors = getCategoryColors(brand.category);
      const shortCat = formatShortCategory(catColors.name);
      return {
        type: key,
        name: brand.brandName,
        modelCode: brand.modelCode,
        tagline: brand.tagline,
        iconSrc: getEffectIconSrc(key),
        category: shortCat,
      };
    })
  ), []);

  const categories = useMemo(() => {
    const unique = Array.from(new Set(availableEffects.map(e => e.category)));
    return ['ALL', ...unique];
  }, [availableEffects]);

  const filteredEffects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return availableEffects.filter(e => {
      const matchesCat = selectedCategory === 'ALL' || e.category === selectedCategory;
      if (!matchesCat) return false;
      if (!q) return true;
      return (
        e.name.toLowerCase().includes(q) ||
        e.type.toLowerCase().includes(q) ||
        e.modelCode.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q) ||
        (e.tagline && e.tagline.toLowerCase().includes(q))
      );
    });
  }, [availableEffects, searchQuery, selectedCategory]);

  if (!track) {
    return (
      <div className="effects-rack effects-rack--empty">
        <div className="effects-rack__empty">
          <img
            src={BRAND_ASSETS.inspectorEmpty}
            alt="DAWG FX Rack"
            className="effects-rack__empty-art"
          />
          <p>{t('fx.noChannel')}</p>
          <span>{t('fx.selectChannel')}</span>
        </div>
      </div>
    );
  }

  const effects = track.insertEffects || track.effects || [];

  const handleAddEffect = (effectType) => {
    handleMixerEffectAdd(track.id, effectType);
    setShowAddMenu(false);
    setSearchQuery('');
    setSelectedCategory('ALL');
  };

  const moveEffect = (dragIndex, hoverIndex) => {
    if (typeof reorderEffect === 'function') {
      reorderEffect(track.id, dragIndex, hoverIndex);
    }
  };

  return (
    <div className="effects-rack">
      {/* Header */}
      <div className="effects-rack__header">
        <div className="effects-rack__title">
          <div
            className="effects-rack__color"
            style={{ backgroundColor: track.color || '#4b5563' }}
          />
          <div className="effects-rack__info">
            <h3>{track.name}</h3>
            <span>
              {showAddMenu
                ? 'Efekt Seç'
                : `${effects.length} ${effects.length === 1 ? t('fx.effect') : t('fx.effects')}`}
            </span>
          </div>
        </div>

        <button
          type="button"
          className={`effects-rack__add-btn ${showAddMenu ? 'effects-rack__add-btn--open' : ''}`}
          onClick={() => setShowAddMenu(prev => !prev)}
          title={showAddMenu ? 'Kapat' : t('fx.addEffect')}
        >
          {showAddMenu ? <X size={14} /> : <Plus size={14} />}
        </button>
      </div>

      {/* Main Body: Full-height Picker OR Active Effects Chain */}
      {showAddMenu ? (
        <div className="effects-rack__picker">
          <div className="effects-rack__add-search">
            <Search size={13} className="effects-rack__add-search-icon" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('fx.search')}
              className="effects-rack__add-search-input"
              autoFocus
            />
            {searchQuery && (
              <button
                type="button"
                className="effects-rack__add-search-clear"
                onClick={() => setSearchQuery('')}
              >
                <X size={12} />
              </button>
            )}
          </div>

          <div
            className="effects-rack__add-cats"
            role="tablist"
            onWheel={(e) => {
              if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                e.currentTarget.scrollLeft += e.deltaY;
              }
            }}
          >
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={selectedCategory === cat}
                className={`effects-rack__add-cat ${selectedCategory === cat ? 'active' : ''}`}
                onClick={() => setSelectedCategory(cat)}
              >
                {cat === 'ALL' ? (t('fx.all') || 'Tümü') : cat}
              </button>
            ))}
          </div>

          <div className="effects-rack__add-list">
            {filteredEffects.length === 0 ? (
              <div className="effects-rack__add-empty">{t('fx.noMatches')}</div>
            ) : (
              filteredEffects.map(effect => (
                <button
                  key={effect.type}
                  type="button"
                  className="effects-rack__add-item"
                  onClick={() => handleAddEffect(effect.type)}
                  title={effect.tagline}
                >
                  <img
                    src={effect.iconSrc}
                    alt={effect.name}
                    width={24}
                    height={24}
                    className="effects-rack__add-badge"
                  />
                  <div className="effects-rack__add-item-text">
                    <div className="effects-rack__add-item-top">
                      <span className="effects-rack__add-item-name">{effect.name}</span>
                      <span className="effects-rack__add-code">{effect.modelCode}</span>
                    </div>
                    <span className="effects-rack__add-item-category">
                      {effect.tagline || effect.category}
                    </span>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      ) : (
        <div className="effects-rack__list">
          {effects.length === 0 ? (
            <div className="effects-rack__no-effects">
              <p>{t('fx.noEffects')}</p>
              <button
                type="button"
                className="effects-rack__empty-cta"
                onClick={() => setShowAddMenu(true)}
              >
                <Plus size={13} strokeWidth={2.2} />
                <span>{t('fx.addEffect') || 'Efekt Ekle'}</span>
              </button>
            </div>
          ) : (
            effects.map((effect, index) => (
              <SortableEffectItem
                key={effect.id}
                index={index}
                effect={effect}
                track={track}
                moveEffect={moveEffect}
              />
            ))
          )}
        </div>
      )}

      {/* Output Routing Footer */}
      {track.type === 'master' ? (
        <div className="effects-rack__routing">
          <div className="effects-rack__routing-label">{t('fx.output')}</div>
          <div className="effects-rack__routing-badge">MAIN OUT</div>
        </div>
      ) : (
        <div className="effects-rack__routing">
          <label
            className="effects-rack__routing-label"
            htmlFor={`fx-routing-select-${track.id}`}
          >
            {t('fx.output')}
          </label>
          <select
            id={`fx-routing-select-${track.id}`}
            className="effects-rack__routing-select"
            value={track.output || 'master'}
            onChange={(e) => {
              if (typeof routeToTrack === 'function') {
                routeToTrack(track.id, e.target.value);
              }
            }}
          >
            {outputTargets.map(target => (
              <option key={target.id} value={target.id}>
                {target.type === 'master'
                  ? 'Master'
                  : target.type === 'bus'
                    ? `Bus · ${target.name}`
                    : target.name}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
};

export default EffectsRack;
