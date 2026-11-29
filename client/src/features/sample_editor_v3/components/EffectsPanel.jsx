import React, { useState, useMemo } from 'react';
import { Plus, Trash2, ChevronUp, Settings, Power, Search, X } from 'lucide-react';
import { EffectFactory } from '@/lib/audio/effects';
import { getEffectIconSrc } from '@/config/brandAssets';
import { useLocale } from '@/store/useLocaleStore';
import './EffectsPanel.css';

const EFFECT_CATEGORIES = {
  'Dynamics & Tone': ['compressor', 'saturator', 'waveshaper', 'multiband-eq', 'bass-enhancer'],
  'Time & Space': ['delay', 'feedback-delay', 'reverb', 'atmos-machine'],
  'Modulation': ['stardust-chorus', 'vortex-phaser', 'tidal-filter', 'ghost-lfo', 'orbit-panner'],
  'Creative': ['arcade-crusher', 'pitch-shifter', 'sample-morph', 'sidechain-compressor'],
};

const EffectsPanel = ({ instrument, onEffectAdd, onEffectRemove, onEffectToggle, onEffectUpdate }) => {
  const { t } = useLocale();
  const [expandedEffect, setExpandedEffect] = useState(null);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const effectChain = instrument?.effectChain || [];

  const getEffectDisplayName = (type) => {
    return EffectFactory.workletEffects?.[type]?.displayName || type;
  };

  const filteredCategories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return Object.entries(EFFECT_CATEGORIES)
      .map(([cat, types]) => ({
        category: cat,
        effects: types.filter((type) => {
          if (!q) return true;
          const label = getEffectDisplayName(type).toLowerCase();
          return label.includes(q) || type.toLowerCase().includes(q) || cat.toLowerCase().includes(q);
        }),
      }))
      .filter((entry) => entry.effects.length > 0);
  }, [searchQuery]);

  const handleAddEffect = (type) => {
    onEffectAdd?.(type);
    setShowAddMenu(false);
    setSearchQuery('');
  };

  const handlePresetSelect = (effectId, presetParams) => {
    Object.keys(presetParams).forEach((paramName) => {
      onEffectUpdate?.(effectId, paramName, presetParams[paramName]);
    });
  };

  return (
    <div className="effects-panel">
      {/* Header */}
      <div className="effects-panel__header">
        <div className="effects-panel__title">
          <div className="effects-panel__info">
            <h3>{instrument?.name || t('sampleEd.tabEffects')}</h3>
            <span>
              {effectChain.length} {effectChain.length === 1 ? t('fx.effect') : t('fx.effects')}
            </span>
          </div>
        </div>

        <button
          type="button"
          className="effects-panel__add-btn"
          onClick={() => setShowAddMenu((prev) => !prev)}
          title={t('sampleEd.addFx')}
        >
          {showAddMenu ? <X size={14} /> : <Plus size={14} />}
        </button>
      </div>

      {/* Add Effect Dropdown with Search & AI Badges */}
      {showAddMenu && (
        <div className="effects-panel__add-menu">
          <div className="effects-panel__search">
            <Search size={13} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('sampleEd.searchFx')}
              autoFocus
            />
            {searchQuery && (
              <button type="button" onClick={() => setSearchQuery('')}>
                <X size={12} />
              </button>
            )}
          </div>

          {filteredCategories.map(({ category, effects }) => (
            <div key={category} className="effects-panel__category">
              <div className="effects-panel__category-title">{category}</div>
              {effects.map((effectType) => {
                const displayName = getEffectDisplayName(effectType);
                return (
                  <button
                    key={effectType}
                    type="button"
                    className="effects-panel__add-item"
                    onClick={() => handleAddEffect(effectType)}
                  >
                    <img
                      src={getEffectIconSrc(effectType)}
                      alt={displayName}
                      width={24}
                      height={24}
                      className="effects-panel__badge"
                    />
                    <span>{displayName}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {/* Effects Grid */}
      <div className="effects-panel__grid">
        {effectChain.map((effect) => (
          <EffectSlot
            key={effect.id}
            effect={effect}
            displayName={getEffectDisplayName(effect.type)}
            isExpanded={expandedEffect === effect.id}
            onToggleExpand={() =>
              setExpandedEffect((prev) => (prev === effect.id ? null : effect.id))
            }
            onToggleEnabled={() => onEffectToggle?.(effect.id)}
            onRemove={() => onEffectRemove?.(effect.id)}
            onParameterChange={(paramName, value) => onEffectUpdate?.(effect.id, paramName, value)}
            onPresetSelect={(presetParams) => handlePresetSelect(effect.id, presetParams)}
            t={t}
          />
        ))}

        {/* Add Effect Card */}
        <button
          type="button"
          className="effect-add-card"
          onClick={() => setShowAddMenu((prev) => !prev)}
        >
          <Plus size={28} />
          <span>{t('sampleEd.addFx')}</span>
        </button>
      </div>
    </div>
  );
};

const EffectSlot = ({
  effect,
  displayName,
  isExpanded,
  onToggleExpand,
  onToggleEnabled,
  onRemove,
  onParameterChange,
  onPresetSelect,
  t,
}) => {
  const presets = EffectFactory.getPresets?.(effect.type) || [];
  const enabled = effect.enabled ?? true;
  const mixKey = effect.parameters?.wet ? 'wet' : effect.parameters?.mix ? 'mix' : null;
  const mixParam = mixKey ? effect.parameters[mixKey] : null;
  const mixRatio =
    mixParam && mixParam.max > mixParam.min
      ? (mixParam.value - mixParam.min) / (mixParam.max - mixParam.min)
      : 0;

  return (
    <div className={`effect-slot ${enabled ? 'effect-slot--enabled' : 'effect-slot--disabled'} ${isExpanded ? 'effect-slot--expanded' : ''}`}>
      <div className="effect-slot__header">
        <div className="effect-slot__title">
          <img
            src={getEffectIconSrc(effect.type)}
            alt={displayName}
            width={26}
            height={26}
            className="effects-panel__badge"
          />
          <span className="effect-slot__name">{displayName}</span>
        </div>
        <div className="effect-slot__controls">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleEnabled?.();
            }}
            className={`effect-slot__power-btn ${enabled ? 'active' : ''}`}
            title={enabled ? 'Bypass' : 'Enable'}
          >
            <Power size={14} />
          </button>
          <button
            type="button"
            onClick={onToggleExpand}
            className="effect-slot__settings-btn"
            title={t('fx.editEffect')}
          >
            {isExpanded ? <ChevronUp size={14} /> : <Settings size={14} />}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemove?.();
            }}
            className="effect-slot__remove-btn"
            title={t('sampleEd.removeFx')}
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      <div className="effect-slot__body">
        {mixParam && (
          <div className="effect-slot__mix">
            <div className="effect-slot__knob">
              <div className="knob-track">
                <div
                  className="knob-fill"
                  style={{
                    transform: `rotate(${mixRatio * 270 - 135}deg)`,
                  }}
                />
              </div>
              <input
                type="range"
                min={mixParam.min}
                max={mixParam.max}
                step={(mixParam.max - mixParam.min) / 100 || 0.01}
                value={mixParam.value}
                onChange={(e) => onParameterChange(mixKey, parseFloat(e.target.value))}
                className="knob-input"
              />
            </div>
            <span className="effect-slot__mix-label">
              MIX {Math.round(mixRatio * 100)}%
            </span>
          </div>
        )}
      </div>

      {isExpanded && (
        <div className="effect-slot__expanded">
          {presets.length > 0 && (
            <div className="effect-slot__presets">
              <label className="effect-slot__presets-label">Presets</label>
              <div className="effect-slot__presets-list">
                {presets.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() => onPresetSelect(preset.params)}
                    className="effect-slot__preset-btn"
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="effect-slot__parameters">
            {Object.keys(effect.parameters || {})
              .filter((key) => key !== 'wet' && key !== 'mix')
              .map((paramName) => {
                const param = effect.parameters[paramName];
                if (!param || typeof param.value !== 'number') return null;

                return (
                  <div key={paramName} className="effect-param">
                    <label className="effect-param__label">
                      <span className="effect-param__name">{param.label || paramName}</span>
                      <span className="effect-param__value">
                        {param.value.toFixed(2)}
                        {param.unit || ''}
                      </span>
                    </label>
                    <input
                      type="range"
                      min={param.min}
                      max={param.max}
                      step={(param.max - param.min) / 100 || 0.01}
                      value={param.value}
                      onChange={(e) => onParameterChange(paramName, parseFloat(e.target.value))}
                      className="effect-param__slider"
                    />
                  </div>
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
};

export default EffectsPanel;
