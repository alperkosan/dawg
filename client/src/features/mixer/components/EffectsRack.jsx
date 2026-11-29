/**
 * EFFECTS RACK
 *
 * FL Studio-inspired effects panel:
 * - List of effects on selected channel
 * - Wet/dry (mix) control per effect
 * - Enable/disable toggle
 * - Drag to reorder
 * - Add effect button
 */

import React, { useState, useRef, useMemo } from 'react';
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
  Settings,
  GripVertical,
  ChevronDown,
  Search,
  X
} from 'lucide-react';
import './EffectsRack.css';

const DND_TYPE = 'MIXER_EFFECT';

// ============================================================================
// SORTABLE EFFECT ITEM
// ============================================================================

const SortableEffectItem = ({ effect, track, index, moveEffect, expandedEffect, setExpandedEffect, t }) => {
  const ref = useRef(null);
  const {
    handleMixerEffectRemove,
    handleMixerEffectChange,
    handleMixerEffectToggle
  } = useMixerStore();

  const [{ isDragging }, drag] = useDrag({
    type: DND_TYPE,
    item: { id: effect.id, index },
    collect: (monitor) => ({
      isDragging: monitor.isDragging(),
    }),
  });

  const [, drop] = useDrop({
    accept: DND_TYPE,
    hover(item, monitor) {
      if (!ref.current) {
        return;
      }
      const dragIndex = item.index;
      const hoverIndex = index;

      // Don't replace items with themselves
      if (dragIndex === hoverIndex) {
        return;
      }

      // Determine rectangle on screen
      const hoverBoundingRect = ref.current?.getBoundingClientRect();

      // Get vertical middle
      const hoverMiddleY = (hoverBoundingRect.bottom - hoverBoundingRect.top) / 2;

      // Determine mouse position
      const clientOffset = monitor.getClientOffset();

      // Get pixels to the top
      const hoverClientY = clientOffset.y - hoverBoundingRect.top;

      // Only perform the move when the mouse has crossed half of the items height
      // When dragging downwards, only move when the cursor is below 50%
      // When dragging upwards, only move when the cursor is above 50%

      // Dragging downwards
      if (dragIndex < hoverIndex && hoverClientY < hoverMiddleY) {
        return;
      }

      // Dragging upwards
      if (dragIndex > hoverIndex && hoverClientY > hoverMiddleY) {
        return;
      }

      // Time to actually perform the action
      moveEffect(dragIndex, hoverIndex);

      // Note: we're mutating the monitor item here!
      // Generally it's better to avoid mutations,
      // but it's good here for the sake of performance
      // to avoid expensive index searches.
      item.index = hoverIndex;
    },
  });

  drag(drop(ref));

  const brand = getPluginBrand(effect.type);
  const categoryColors = getCategoryColors(brand.category);
  const iconSrc = getEffectIconSrc(effect.type);
  const isExpanded = expandedEffect === effect.id;
  const mix = effect.settings?.wet !== undefined ? effect.settings.wet : 1.0;
  const isEnabled = !effect.bypass;

  const handleWetDryChange = (effectId, value) => {
    handleMixerEffectChange(track.id, effectId, 'wet', value);
  };

  return (
    <div
      ref={ref}
      className={`effects-rack__item ${effect.bypass ? 'effects-rack__item--disabled' : ''} ${isDragging ? 'effects-rack__item--dragging' : ''}`}
      style={{
        opacity: isDragging ? 0.5 : 1,
        borderLeft: `2px solid ${isEnabled ? categoryColors.primary : 'rgba(148,163,184,0.3)'}`,
      }}
    >
      {/* Effect Header */}
      <div className="effects-rack__item-header">
        <div className="effects-rack__drag-handle" style={{ cursor: 'grab' }}>
          <GripVertical size={12} />
        </div>

        <button
          type="button"
          className="effects-rack__item-info"
          onClick={() => usePanelsStore.getState().togglePluginPanel(effect, track)}
          title={`Open ${brand.brandName} (${brand.modelCode})`}
          style={{
            background: 'transparent',
            border: 'none',
            padding: 0,
            cursor: 'pointer',
            textAlign: 'left',
            flex: 1,
            minWidth: 0,
          }}
        >
          <img
            src={iconSrc}
            alt={brand.brandName}
            width={22}
            height={22}
            className="effects-rack__item-badge"
            style={{ borderColor: isEnabled ? `${categoryColors.primary}80` : 'rgba(148,163,184,0.25)' }}
          />
          <span className="effects-rack__item-name" style={{ fontWeight: 700, letterSpacing: '0.04em' }}>
            {brand.brandName}
          </span>
          <span
            style={{
              fontSize: '9px',
              fontFamily: 'monospace',
              fontWeight: 700,
              padding: '1px 4px',
              borderRadius: '3px',
              color: categoryColors.secondary,
              background: `${categoryColors.primary}1a`,
              border: `1px solid ${categoryColors.primary}38`,
              flexShrink: 0,
            }}
          >
            {brand.modelCode}
          </span>
        </button>

        <div className="effects-rack__item-controls">
          <button
            className={`effects-rack__power-btn ${isEnabled ? 'active' : ''}`}
            onClick={() => handleMixerEffectToggle(track.id, effect.id)}
            title={isEnabled ? 'Disable' : 'Enable'}
          >
            <Power size={12} />
          </button>

          <button
            className="effects-rack__expand-btn"
            onClick={() => setExpandedEffect(isExpanded ? null : effect.id)}
          >
            <ChevronDown
              size={12}
              style={{ transform: isExpanded ? 'rotate(180deg)' : 'rotate(0deg)' }}
            />
          </button>

          <button
            className="effects-rack__delete-btn"
            onClick={() => handleMixerEffectRemove(track.id, effect.id)}
            title="Remove"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      {/* Wet/Dry Slider */}
      <div
        className="effects-rack__mix-control"
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
      >
        <label>Mix</label>
        <div className="effects-rack__mix-slider-container">
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={mix}
            onChange={(e) => handleWetDryChange(effect.id, parseFloat(e.target.value))}
            className="effects-rack__mix-slider"
          />
          <span className="effects-rack__mix-value">
            {Math.round(mix * 100)}%
          </span>
        </div>
      </div>

      {/* Expanded Parameters */}
      {isExpanded && (
        <div className="effects-rack__params">
          <div className="effects-rack__param">
            <label>Parameters</label>
            <button
              className="effects-rack__settings-btn"
              onClick={() => usePanelsStore.getState().togglePluginPanel(effect, track)}
              title={t('fx.editEffect')}
            >
              <Settings size={12} />
              <span>{t('fx.editEffect')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export const EffectsRack = ({ track }) => {
  const { t } = useLocale();
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [expandedEffect, setExpandedEffect] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');

  const {
    handleMixerEffectAdd,
    reorderEffect
  } = useMixerStore();

  // Get available effects from plugin registry with DAWG Audio branding & AI badges
  const availableEffects = useMemo(() => (
    Object.keys(pluginRegistry).map(key => {
      const brand = getPluginBrand(key);
      const catColors = getCategoryColors(brand.category);
      return {
        type: key,
        name: brand.brandName,
        modelCode: brand.modelCode,
        tagline: brand.tagline,
        iconSrc: getEffectIconSrc(key),
        category: catColors.name,
        color: catColors.primary,
        secondary: catColors.secondary,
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
            <span>{effects.length} {effects.length === 1 ? t('fx.effect') : t('fx.effects')}</span>
          </div>
        </div>

        <button
          className={`effects-rack__add-btn ${showAddMenu ? 'effects-rack__add-btn--open' : ''}`}
          onClick={() => setShowAddMenu(!showAddMenu)}
          title={t('fx.addEffect')}
        >
          {showAddMenu ? <X size={14} /> : <Plus size={14} />}
        </button>
      </div>

      {/* Add Effect Menu with Search + Category Chips + AI Hardware Badges */}
      {showAddMenu && (
        <div className="effects-rack__add-menu">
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

          <div className="effects-rack__add-cats">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                className={`effects-rack__add-cat ${selectedCategory === cat ? 'active' : ''}`}
                onClick={() => setSelectedCategory(cat)}
              >
                {cat === 'ALL' ? t('fx.all') : cat}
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
                  className="effects-rack__add-item"
                  onClick={() => handleAddEffect(effect.type)}
                  title={effect.tagline}
                >
                  <img
                    src={effect.iconSrc}
                    alt={effect.name}
                    width={30}
                    height={30}
                    className="effects-rack__add-badge"
                    style={{ borderColor: `${effect.color}66` }}
                  />
                  <div className="effects-rack__add-item-text">
                    <span className="effects-rack__add-item-name" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span>{effect.name}</span>
                      <span
                        className="effects-rack__add-code"
                        style={{
                          color: effect.secondary,
                          background: `${effect.color}1a`,
                          borderColor: `${effect.color}3d`,
                        }}
                      >
                        {effect.modelCode}
                      </span>
                    </span>
                    <span className="effects-rack__add-item-category">
                      {effect.category}{effect.tagline ? ` • ${effect.tagline}` : ''}
                    </span>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {/* Effects List */}
      <div className="effects-rack__list">
        {effects.length === 0 ? (
          <div className="effects-rack__no-effects">
            <p>{t('fx.noEffects')}</p>
            <span>{t('fx.clickPlus')}</span>
          </div>
        ) : (
          effects.map((effect, index) => (
            <SortableEffectItem
              key={effect.id}
              index={index}
              effect={effect}
              track={track}
              moveEffect={moveEffect}
              expandedEffect={expandedEffect}
              setExpandedEffect={setExpandedEffect}
              t={t}
            />
          ))
        )}
      </div>

      {/* Routing Info */}
      {track.type !== 'master' && (
        <div className="effects-rack__routing">
          <div className="effects-rack__routing-label">{t('fx.output')}</div>
          <div className="effects-rack__routing-value">
            {track.output || 'Master'}
          </div>
        </div>
      )}
    </div>
  );
};

export default EffectsRack;
