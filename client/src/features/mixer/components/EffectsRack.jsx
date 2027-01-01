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
import { mixerStep } from '@/store/mixerHistory';
import { followTouch } from '@/lib/ui/touchDrag';
import { wouldLoop } from '@/lib/audio/mixerRoutes';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useLocale } from '@/store/useLocaleStore';
import { pluginRegistry } from '@/config/pluginConfig';
import { JOBS, getPlate } from '@/components/plugins/kit/plates';
import { NewMark } from '@/components/common/NewMark';
import { useNewItems } from '@/hooks/useNewItems';
import { openAutomationMenu } from '@/components/automation/openMenu';
import { useHeard } from '@/lib/automation/heard';
import { mixOf, targetOf } from '@/lib/automation/targets';
import { U } from '@/components/plugins/kit/units';
import { EffectIcon } from '@/components/plugins/kit/EffectIcon';
import { BRAND_ASSETS } from '@/config/brandAssets';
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

// "yanki" finds "yankı", "olu" finds "ölü"
const plain = (text) => text.toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replaceAll('ı', 'i');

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

  const places = () => [...cardRef.current.parentElement.children];
  const handleSortKey = (e) => {
    const to = index + ({ ArrowUp: -1, ArrowDown: 1 }[e.key] || 0);
    if (to === index || to < 0 || to >= places().length) return;
    e.preventDefault();
    moveEffect(index, to);
  };
  // Browsers drag and drop with the mouse only. A finger on the handle carries the card past the others
  const handleSortTouch = (e) => followTouch(e, {
    move: ({ clientX, clientY }) => {
      const from = places().indexOf(cardRef.current), to = places().indexOf(document.elementFromPoint(clientX, clientY)?.closest('.effects-rack__item'));
      if (to >= 0 && to !== from) moveEffect(from, to);
    },
    end: () => {},
    cancel: () => {},
  });

  // Only the drag handle initiates drag; card receives drop & preview
  drag(dragHandleRef);
  preview(drop(cardRef));

  const { t } = useLocale();
  const plate = getPlate(effect.type);
  const defaults = pluginRegistry[effect.type]?.defaultSettings;
  const blend = mixOf(defaults);
  const mix = blend ? effect.settings?.[blend.key] ?? (effect.type === 'ModernReverb' ? 0.25 : defaults[blend.key]) : 1;
  const mixLabel = effect.type === 'ModernReverb' && effect.settings?.engine >= 0.5 ? t('reverb.wet') :
    effect.type === 'ModernDelay' && effect.settings?.engine >= 0.5 ? t('delay.wet') : 'Mix';
  const target = blend && targetOf(
    { kind: 'effect', channelId: track.id, effectId: effect.id, key: blend.key, owner: plate.name },
    { label: mixLabel, min: 0, max: blend.max, unit: blend.max === 1 ? U.pct : U.pct100 }
  );
  const heardMix = useHeard(target, mix);
  const mixPercent = blend ? Math.round((heardMix / blend.max) * 100) : 100;
  const isEnabled = !effect.bypass;

  const handleWetDryChange = (value) => {
    mixerStep({ what: 'fxMix', id: track.id, held: true, of: effect.id }, () => handleMixerEffectChange(track.id, effect.id, blend.key, value));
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
          role="button"
          tabIndex={0}
          data-own-arrows
          onKeyDown={handleSortKey}
          onPointerDown={handleSortTouch}
          aria-label={`${t(`fxkind.${effect.type}`)}. ${t('fx.drag')}`}
          title={t('fx.drag')}
        >
          <GripVertical size={12} />
        </div>

        <button
          type="button"
          className="effects-rack__item-info"
          onClick={() => usePanelsStore.getState().togglePluginPanel(effect, track)}
          title={`${t(`fxkind.${effect.type}`)} — ${t(`fxdoes.${effect.type}`)}`}
        >
          <EffectIcon type={effect.type} size={24} />
          <span className="effects-rack__item-name">{t(`fxkind.${effect.type}`)}</span>
          {plate.name !== t(`fxkind.${effect.type}`) && <span className="effects-rack__add-item-brand">{plate.name}</span>}
        </button>

        <div className="effects-rack__item-controls">
          <button
            type="button"
            className={`effects-rack__power-btn ${isEnabled ? 'active' : ''}`}
            onClick={() => mixerStep({ what: 'fxPower', id: track.id }, () => handleMixerEffectToggle(track.id, effect.id))}
            aria-pressed={isEnabled}
            aria-label={`${t(`fxkind.${effect.type}`)}: ${t(isEnabled ? 'fx.turnOff' : 'fx.turnOn')}`}
            title={t(isEnabled ? 'fx.turnOff' : 'fx.turnOn')}
          >
            <Power size={12} />
          </button>

          <button
            type="button"
            className="effects-rack__delete-btn"
            onClick={() => mixerStep({ what: 'fxRemove', id: track.id }, () => handleMixerEffectRemove(track.id, effect.id))}
            aria-label={`${t(`fxkind.${effect.type}`)}: ${t('fx.remove')}`}
            title={t('fx.remove')}
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      {/* Inline Mix Row — completely isolated from drag-and-drop */}
      {blend && <div
        className="effects-rack__mix-row"
        onContextMenu={(e) => openAutomationMenu(e, target, mix)}
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <span className="effects-rack__mix-label">{mixLabel}</span>
        <input
          type="range"
          min="0"
          max={blend.max}
          step={blend.max / 100}
          value={heardMix}
          draggable={false}
          onDragStart={(e) => e.preventDefault()}
          onChange={(e) => handleWetDryChange(parseFloat(e.target.value))}
          className="effects-rack__mix-slider"
          style={{ '--mix-pct': `${mixPercent}%` }}
          aria-label={`${t(`fxkind.${effect.type}`)} ${mixLabel}`}
        />
        <span className="effects-rack__mix-value">{mixPercent}%</span>
      </div>}
    </div>
  );
};

// ============================================================================
// MAIN EFFECTS RACK
// ============================================================================

export const EffectsRack = ({ track, onRemoveTrack }) => {
  const { t } = useLocale();
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedJob, setSelectedJob] = useState('ALL');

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

  const { isNew, markTried } = useNewItems();

  const outputTargets = useMemo(() => {
    if (!track || track.type === 'master') return [];
    const master = mixerTracks.filter(tr => tr.type === 'master');
    const open = mixerTracks.filter(tr => tr.id === track.output || !wouldLoop(mixerTracks, track.id, tr.id));
    const buses = open.filter(tr => tr.type === 'bus');
    const tracks = open.filter(tr => tr.type === 'track');
    return [...master, ...buses, ...tracks];
  }, [mixerTracks, track]);

  const effectGroups = useMemo(() => {
    const words = plain(searchQuery.trim()).split(/\s+/);
    const all = Object.keys(pluginRegistry).map((type) => {
      const { name, job, find, added } = getPlate(type);
      return { type, name, job, find, added, kind: t(`fxkind.${type}`), does: t(`fxdoes.${type}`) };
    });
    const has = (text) => {
      const parts = plain(text).split(/[^a-z0-9]+/);
      return words.every((word) => parts.some((part) => part.startsWith(word)));
    };
    // The sentence counts only when no name fits: "bas" is the bass, not "bastırır"
    const named = all.filter((e) => has([e.type, e.name, e.find, e.kind, t(`fxjob.${e.job}`)].join(' ')));
    const found = named.length ? named : all.filter((e) => has(e.does));
    // A search looks everywhere, whichever tab is open
    return JOBS.filter((job) => searchQuery.trim() || selectedJob === 'ALL' || job === selectedJob)
      .map((job) => ({ job, effects: found.filter((e) => e.job === job) }))
      .filter((group) => group.effects.length);
  }, [searchQuery, selectedJob, t]);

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
    mixerStep({ what: 'fxAdd', id: track.id }, () => handleMixerEffectAdd(track.id, effectType));
    markTried(`effect:${effectType}`);
    setShowAddMenu(false);
    setSearchQuery('');
    setSelectedJob('ALL');
  };

  const moveEffect = (dragIndex, hoverIndex) => {
    if (typeof reorderEffect === 'function') {
      mixerStep({ what: 'fxOrder', id: track.id, held: true }, () => reorderEffect(track.id, dragIndex, hoverIndex));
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
                ? t('fx.pick')
                : `${effects.length} ${effects.length === 1 ? t('fx.effect') : t('fx.effects')}`}
            </span>
          </div>
        </div>

        {track.type !== 'master' && onRemoveTrack && (
          <button type="button" className="effects-rack__delete-btn" onClick={() => onRemoveTrack(track)} aria-label={`${t('mixer.removeTitle')}: ${track.name}`} title={`${t('mixer.removeTitle')} (Del)`}>
            <Trash2 size={14} />
          </button>
        )}
        <button
          type="button"
          className={`effects-rack__add-btn ${showAddMenu ? 'effects-rack__add-btn--open' : ''}`}
          onClick={() => setShowAddMenu(prev => !prev)}
          aria-label={t(showAddMenu ? 'fx.close' : 'fx.addEffect')}
          title={t(showAddMenu ? 'fx.close' : 'fx.addEffect')}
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
            {['ALL', ...JOBS].map((job) => (
              <button
                key={job}
                type="button"
                role="tab"
                aria-selected={selectedJob === job}
                className={`effects-rack__add-cat ${selectedJob === job ? 'active' : ''}`}
                onClick={() => setSelectedJob(job)}
              >
                {job === 'ALL' ? t('fx.all') : t(`fxjob.${job}`)}
              </button>
            ))}
          </div>

          <div className="effects-rack__add-list">
            {effectGroups.length === 0 && <div className="effects-rack__add-empty">{t('fx.noMatches')}</div>}
            {effectGroups.map(({ job, effects: list }) => (
              <section key={job} className="effects-rack__add-group" aria-label={t(`fxjob.${job}`)}>
                {effectGroups.length > 1 && <h4>{t(`fxjob.${job}`)}</h4>}
                {list.map(({ type, name, kind, does, added }) => (
                  <button key={type} type="button" className="effects-rack__add-item" onClick={() => handleAddEffect(type)} title={does}>
                    <EffectIcon type={type} />
                    <span className="effects-rack__add-item-text">
                      <span className="effects-rack__add-item-top">
                        <span className="effects-rack__add-item-name">{kind}</span>
                        {isNew(`effect:${type}`, added) && <NewMark />}
                        {name !== kind && <span className="effects-rack__add-item-brand">{name}</span>}
                      </span>
                      <span className="effects-rack__add-item-does">{does}</span>
                    </span>
                  </button>
                ))}
              </section>
            ))}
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
                <span>{t('fx.addEffect')}</span>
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
          <div className="effects-rack__routing-badge">{t('mixer.mainOut')}</div>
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
                mixerStep({ what: 'output', id: track.id }, () => routeToTrack(track.id, e.target.value));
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
