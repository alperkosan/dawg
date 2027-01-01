/**
 * MIXER CHANNEL V3 — Compact Pro Console Strip
 *
 * Ergonomic Top -> Bottom Signal Flow:
 * 1. Top color stripe + Channel Index (M / 01 / 02) + Renameable Nameplate
 * 2. Per-Strip FX Mini-Slots (click to open Effects Rack on this channel)
 * 3. Bipolar Pan Knob (12 o'clock sweep) + Readout
 * 4. Side-by-Side Fader + Stereo Mini-Meter Bay (zero vertical overflow!)
 * 5. Crisp dB Readout
 * 6. Tactile Hardware M / S / MONO Keycaps
 * 7. Target-Based Send Routing Slot (reactive!)
 */

import { useLocale } from '@/store/useLocaleStore';
import { EffectIcon } from '@/components/plugins/kit/EffectIcon';
import React, { useState, useRef, memo, useCallback, useMemo } from 'react';
import { useMixerStore } from '@/store/useMixerStore';
import { MixerService } from '@/lib/services/MixerService';
import { mixerStep } from '@/store/mixerHistory';
import { bulkKey } from '@/lib/ui/bulkSwitch';
import { groupOf, moveTogether } from '../channelSelection';
import { channelSwitches } from '../channelSwitches';
import { Fader } from '@/components/controls/base/Fader';
import { Knob } from '@/components/controls/base/Knob';
import { MIN_DB, MAX_DB } from '@/lib/utils/levelScale';
import { openAutomationMenu } from '@/components/automation/openMenu';
import { useHeard } from '@/lib/automation/heard';
import { targetOf } from '@/lib/automation/targets';
import { U } from '@/components/plugins/kit/units';
import { ChannelMiniMeter } from './ChannelMeter';
import { FaderScale } from './FaderScale';
import { SendAcceptButton } from './SendAcceptButton';
import './MixerChannel.css';

const formatPanReadout = (val) => {
  if (Math.abs(val) < 2) return 'C';
  return val > 0 ? `R${Math.round(val)}` : `L${Math.round(-val)}`;
};

const isControl = (target) => Boolean(target?.closest?.('[role="slider"], button, input, .mixer-channel-2__volume-label'));

const MixerChannelComponent = ({
  trackId,
  channelNumber = null,
  isActive,
  isSelected = false,
  isMaster,
  isNarrow = false,
  onClick,
  onOpenEffectsRack,
  activeTrackId,
  isVisible = true
}) => {
  const { t } = useLocale();
  const track = useMixerStore(
    useMemo(() => (state) => state.mixerTracks.find(t => t.id === trackId), [trackId])
  );
  // Reactive sourceTrack subscription so SendAcceptButton updates immediately when sends change!
  const sourceTrack = useMixerStore(
    useMemo(() => (state) => state.mixerTracks.find(t => t.id === activeTrackId), [activeTrackId])
  );

  const handleMixerParamChange = useMixerStore(state => state.handleMixerParamChange);
  const switches = channelSwitches(trackId, { isMaster });
  const toggleMono = useMixerStore(state => state.toggleMono);
  const setTrackName = useMixerStore(state => state.setTrackName);
  const isMuted = useMixerStore(
    useMemo(() => (state) => state.mutedChannels?.has(trackId) || false, [trackId])
  );
  const isSolo = useMixerStore(
    useMemo(() => (state) => state.soloedChannels?.has(trackId) || false, [trackId])
  );
  const isMono = useMixerStore(
    useMemo(() => (state) => state.monoChannels?.has(trackId) || false, [trackId])
  );

  const [isEditingName, setIsEditingName] = useState(false);
  const [editedName, setEditedName] = useState(track?.name || '');
  const colorBarRef = useRef(null);
  const pressedControl = useRef(false);

  const resolvedTrackId = track?.id || trackId;

  const handleVolumeChange = useCallback((value) => {
    if (groupOf(resolvedTrackId).length > 1) return moveTogether(resolvedTrackId, 'volume', value);
    MixerService.setTrackVolume(resolvedTrackId, value);
    mixerStep({ what: 'volume', id: resolvedTrackId, held: true }, () => handleMixerParamChange(resolvedTrackId, 'volume', value));
  }, [resolvedTrackId, handleMixerParamChange]);

  const handlePanChange = useCallback((normalizedPan) => {
    if (groupOf(resolvedTrackId).length > 1) return moveTogether(resolvedTrackId, 'pan', normalizedPan);
    MixerService.setTrackPan(resolvedTrackId, normalizedPan);
    mixerStep({ what: 'pan', id: resolvedTrackId, held: true }, () => handleMixerParamChange(resolvedTrackId, 'pan', normalizedPan));
  }, [resolvedTrackId, handleMixerParamChange]);

  const place = { kind: 'channel', channelId: resolvedTrackId, owner: track?.name || resolvedTrackId };
  const volumeTarget = targetOf({ ...place, key: 'volume' }, { label: t('auto.volume'), min: MIN_DB, max: MAX_DB, curve: 'fader', unit: U.db });
  const panTarget = targetOf({ ...place, key: 'pan' }, { label: t('auto.pan'), min: -1, max: 1, unit: U.pan });
  const setVolume = track?.volume !== undefined ? track.volume : 0;
  const setPan = track?.pan !== undefined ? track.pan : 0;
  // While the song moves them they show where they stand
  const volume = useHeard(volumeTarget, setVolume);
  const panNormalized = useHeard(panTarget, setPan);
  const panDisplay = Math.round(panNormalized * 100);
  const panLabel = formatPanReadout(panDisplay);

  const handleColorClick = useCallback((e) => {
    e.stopPropagation();
    if (colorBarRef.current && onClick) {
      const rect = colorBarRef.current.getBoundingClientRect();
      onClick({ type: 'color-picker', trackId: resolvedTrackId, rect });
    }
  }, [resolvedTrackId, onClick]);

  const handleChannelSelect = useCallback((e) => {
    // Using a fader or a button is no choice of this strip alone: those chosen with it stay. A drag can end beside its knob,
    // and is then a click on the strip, so where it began counts
    const onControl = isControl(e?.target) || pressedControl.current;
    pressedControl.current = false;
    onClick?.(onControl ? undefined : e);
  }, [onClick]);

  if (!track) return null;

  const effectsList = track.insertEffects || track.effects || [];
  const activeFxCount = effectsList.filter(fx => !fx?.bypass).length;
  const badgeCode = isMaster
    ? 'M'
    : track.type === 'bus'
      ? `B${channelNumber ?? ''}`
      : String(channelNumber ?? '1').padStart(2, '0');

  const handleNameDoubleClick = (e) => {
    e.stopPropagation();
    setIsEditingName(true);
    setEditedName(track.name);
  };

  const handleNameBlur = () => {
    if (editedName.trim() && editedName !== track.name) {
      mixerStep({ what: 'name', id: track.id }, () => setTrackName(track.id, editedName.trim()));
    } else {
      setEditedName(track.name);
    }
    setIsEditingName(false);
  };

  const handleNameKeyDown = (e) => {
    if (e.key === 'Enter') {
      handleNameBlur();
    } else if (e.key === 'Escape') {
      setEditedName(track.name);
      setIsEditingName(false);
    }
  };

  const handleFxSlotClick = (e) => {
    e.stopPropagation();
    onClick?.();
    onOpenEffectsRack?.();
  };

  // In a narrow strip the name stands beside the fader, where it has the whole height
  const nameplate = isEditingName ? (
    <input
      type="text"
      className="mixer-channel-2__name-input"
      value={editedName}
      onChange={(e) => setEditedName(e.target.value)}
      onBlur={handleNameBlur}
      onKeyDown={handleNameKeyDown}
      autoFocus
      onClick={(e) => e.stopPropagation()}
    />
  ) : (
    <div
      className="mixer-channel-2__name"
      onDoubleClick={handleNameDoubleClick}
      title={t('mixer.rename', { name: track.name })}
    >
      {track.name}
    </div>
  );

  return (
    <div
      className={`mixer-channel-2 ${isNarrow ? 'mixer-channel-2--narrow' : ''} ${isActive ? 'mixer-channel-2--active' : ''} ${isSelected ? 'mixer-channel-2--chosen' : ''} ${isMaster ? 'mixer-channel-2--master' : ''} ${isMuted ? 'mixer-channel-2--muted' : ''}`}
      onClick={handleChannelSelect}
      onMouseDownCapture={(e) => { pressedControl.current = isControl(e.target); }}
      data-channel-id={track.id}
      data-chosen={isSelected || undefined}
    >
      {/* 1. Header: Color Stripe + Channel Index + Name */}
      <div className="mixer-channel-2__header">
        <div
          ref={colorBarRef}
          className="mixer-channel-2__color"
          style={{ backgroundColor: track.color || 'var(--zenith-accent-cool)' }}
          onClick={handleColorClick}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter') handleColorClick(e); }}
          aria-label={t('mixer.color', { name: track.name })}
          title={t('mixer.color', { name: track.name })}
        />
        <div className="mixer-channel-2__meta-row">
          <span className={`mixer-channel-2__index ${isMaster ? 'is-master' : ''}`}>
            {badgeCode}
          </span>
          {activeFxCount > 0 && (
            <span
              className="mixer-channel-2__fx-dot"
              title={t('mixer.fxActive', { count: activeFxCount })}
            >
              {activeFxCount}
            </span>
          )}
        </div>
        <div className="mixer-channel-2__name-container">{(!isNarrow || isEditingName) && nameplate}</div>
      </div>

      {/* 2. Per-Strip FX Mini-Slots (Instant Console FX Visibility) */}
      <button
        type="button"
        className={`mixer-channel-2__fx-rack-pill ${effectsList.length > 0 ? 'has-fx' : ''}`}
        onClick={handleFxSlotClick}
        title={
          effectsList.length > 0
            ? t('mixer.openFx', { list: effectsList.map(fx => t(`fxkind.${fx.type}`)).join(' → ') })
            : t('mixer.openFxEmpty')
        }
      >
        {effectsList.length > 0 ? (
          <span className="mixer-channel-2__fx-summary">
            {effectsList.slice(0, isNarrow ? 2 : 3).map((fx) => <EffectIcon key={fx.id} type={fx.type} size={16} />)}
          </span>
        ) : (
          <span className="mixer-channel-2__fx-empty">+ FX</span>
        )}
      </button>

      {/* 3. Bipolar Pan Control */}
      <div className="mixer-channel-2__pan-container" onContextMenu={(e) => openAutomationMenu(e, panTarget, setPan)}>
        <Knob
          value={panDisplay}
          min={-100}
          max={100}
          defaultValue={0}
          bipolar={true}
          valueFormatter={formatPanReadout}
          onChange={(val) => handlePanChange(val / 100)}
          size={28}
          variant="mixer"
          showValue={false}
          aria-label={t('mixer.panOf', { name: track.name })}
        />
        <span className="mixer-channel-2__pan-label">{panLabel}</span>
      </div>

      {/* 4. Side-by-Side Fader + Stereo Level Meter Bay */}
      <div className="mixer-channel-2__fader-bay">
        {isNarrow && !isEditingName && nameplate}
        <div className="mixer-channel-2__fader-slot" onContextMenu={(e) => openAutomationMenu(e, volumeTarget, setVolume)}>
          <Fader
            value={volume}
            min={MIN_DB}
            max={MAX_DB}
            defaultValue={0}
            onChange={handleVolumeChange}
            height="100%"
            width={isNarrow ? 22 : 30}
            variant="mixer"
            showValue={false}
            unit="dB"
            precision={1}
            aria-label={t('mixer.volumeOf', { name: track.name })}
          />
        </div>
        {!isNarrow && <FaderScale />}
        <div className="mixer-channel-2__meter-slot">
          <ChannelMiniMeter trackId={track.id} isVisible={isVisible} />
        </div>
      </div>

      {/* 5. Precision dB Readout */}
      <div
        className={`mixer-channel-2__volume-label ${volume > 0.1 ? 'is-hot' : ''}`}
        onDoubleClick={(e) => {
          e.stopPropagation();
          handleVolumeChange(0);
        }}
        title={t('mixer.toZero')}
      >
        {volume <= -59.5 ? '-∞' : `${volume > 0 ? '+' : ''}${volume.toFixed(1)}`}
      </div>

      {/* 6. Tactile Hardware M / S / MONO Keycaps */}
      <div className="mixer-channel-2__controls">
        <button
          type="button"
          className={`mixer-channel-2__btn mixer-channel-2__btn--mute ${isMuted ? 'active' : ''}`}
          {...switches.mute}
          aria-pressed={isMuted}
          aria-label={t('mixer.muteOf', { name: track.name })}
          title={`${t(isMaster ? 'mixer.muteMaster' : 'mixer.mute')} (M)\n${t(isMaster ? 'mixer.allHint' : 'mixer.muteHint', { key: bulkKey() })}`}
        >
          M
        </button>

        {!isMaster && (
          <button
            type="button"
            className={`mixer-channel-2__btn mixer-channel-2__btn--solo ${isSolo ? 'active' : ''}`}
            {...switches.solo}
            aria-pressed={isSolo}
            aria-label={t('mixer.soloOf', { name: track.name })}
            title={`${t('mixer.solo')} (S)\n${t('mixer.soloHint', { key: bulkKey() })}`}
          >
            S
          </button>
        )}

        <button
          type="button"
          className={`mixer-channel-2__btn mixer-channel-2__btn--mono ${isMono ? 'active' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            mixerStep({ what: 'mono', id: track.id }, () => toggleMono(track.id));
          }}
          aria-pressed={isMono}
          aria-label={t('mixer.monoOf', { name: track.name })}
          title={t(isMono ? 'mixer.stereoHint' : 'mixer.monoHint')}
        >
          {/* One ring for mono, two for stereo. Ø stands for turned polarity, which this is not */}
          <svg width="15" height="10" viewBox="0 0 15 10" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
            {isMono ? <circle cx="7.5" cy="5" r="4" /> : <><circle cx="5" cy="5" r="4" /><circle cx="10" cy="5" r="4" /></>}
          </svg>
        </button>
      </div>

      {/* 7. Bottom Routing Slot (identical 44px height on Master & Tracks for horizontal fader alignment) */}
      <div className="mixer-channel-2__bottom">
        {isMaster ? (
          <div className="mixer-channel-2__master-tag">{t('mixer.mainOut')}</div>
        ) : (
          <SendAcceptButton targetTrack={track} sourceTrack={sourceTrack} />
        )}
      </div>
    </div>
  );
};

export const MixerChannel = memo(MixerChannelComponent, (prevProps, nextProps) => {
  return (
    prevProps.trackId === nextProps.trackId &&
    prevProps.channelNumber === nextProps.channelNumber &&
    prevProps.isActive === nextProps.isActive &&
    prevProps.isSelected === nextProps.isSelected &&
    prevProps.isMaster === nextProps.isMaster &&
    prevProps.isNarrow === nextProps.isNarrow &&
    prevProps.activeTrackId === nextProps.activeTrackId &&
    prevProps.isVisible === nextProps.isVisible
  );
});

MixerChannel.displayName = 'MixerChannel';

export default MixerChannel;
