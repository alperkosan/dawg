import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ImageOff, RefreshCcw, Repeat } from 'lucide-react';
import { WaveformV3 } from './WaveformV3';
import { WaveformToolbar } from './WaveformToolbar';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useLocale } from '@/store/useLocaleStore';
import { cleanSlices, detectSlices, keyName, noteOfSlice, sliceWindows } from '@/lib/audio/instruments/sample/slices';

const clamp01 = (value) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
const MIN_WINDOW = 0.002;
const defaultRegion = { start: 0, end: 1, loopStart: 0, loopEnd: 1, loopEnabled: false };

const normalizeRegion = (state, changedKeys = []) => {
  const next = {
    ...defaultRegion,
    ...state,
  };
  next.start = clamp01(next.start);
  next.end = clamp01(next.end);
  if (next.end - next.start < MIN_WINDOW) {
    if (changedKeys.includes('start') && !changedKeys.includes('end')) {
      next.end = clamp01(next.start + MIN_WINDOW);
    } else {
      next.start = clamp01(next.end - MIN_WINDOW);
    }
  }

  next.loopStart = clamp01(Math.max(next.start, next.loopStart));
  next.loopEnd = clamp01(Math.min(next.end, next.loopEnd));
  if (next.loopEnd - next.loopStart < MIN_WINDOW) {
    if (changedKeys.includes('loopStart') && !changedKeys.includes('loopEnd')) {
      next.loopEnd = clamp01(next.loopStart + MIN_WINDOW);
    } else {
      next.loopStart = clamp01(next.loopEnd - MIN_WINDOW);
    }
  }

  next.loopEnabled = !!next.loopEnabled;
  return next;
};

const formatSeconds = (seconds) => {
  if (!Number.isFinite(seconds)) return '0ms';
  if (seconds >= 1) return `${seconds.toFixed(2)}s`;
  return `${Math.round(seconds * 1000)}ms`;
};

const formatPercent = (ratio) => `${(ratio * 100).toFixed(1)}%`;

const buildRegionFromInstrument = (instrument) => ({
  start: instrument?.sampleStart ?? 0,
  end: instrument?.sampleEnd ?? 1,
  loopStart: instrument?.loopStart ?? (instrument?.sampleStart ?? 0),
  loopEnd: instrument?.loopEnd ?? (instrument?.sampleEnd ?? 1),
  loopEnabled: !!instrument?.loop,
});

const clampRegionValue = (value, fallback = 0) => {
  if (typeof value !== 'number' || Number.isNaN(value)) return fallback;
  return Math.min(1, Math.max(0, value));
};

const instrumentRegionToDisplay = (region, reverse) => {
  if (!reverse) return region;
  const start = clampRegionValue(region.start, 0);
  const end = clampRegionValue(region.end, 1);
  const loopStart = clampRegionValue(region.loopStart, start);
  const loopEnd = clampRegionValue(region.loopEnd, end);
  const toDisplayRange = (a, b) => {
    let startVal = clampRegionValue(1 - b, 0);
    let endVal = clampRegionValue(1 - a, 1);
    if (endVal < startVal) [startVal, endVal] = [endVal, startVal];
    return [startVal, endVal];
  };
  const [displayStart, displayEnd] = toDisplayRange(start, end);
  const [displayLoopStart, displayLoopEnd] = toDisplayRange(loopStart, loopEnd);
  return {
    start: displayStart,
    end: displayEnd,
    loopStart: displayLoopStart,
    loopEnd: displayLoopEnd,
    loopEnabled: region.loopEnabled,
  };
};

const displayRegionToInstrument = (region, reverse) => {
  if (!reverse) {
    return {
      sampleStart: clampRegionValue(region.start, 0),
      sampleEnd: clampRegionValue(region.end, 1),
      loopStart: clampRegionValue(region.loopStart, region.start ?? 0),
      loopEnd: clampRegionValue(region.loopEnd, region.end ?? 1),
      loopEnabled: region.loopEnabled,
    };
  }
  const start = clampRegionValue(region.start, 0);
  const end = clampRegionValue(region.end, 1);
  const loopStart = clampRegionValue(region.loopStart, start);
  const loopEnd = clampRegionValue(region.loopEnd, end);

  const toInstrumentRange = (a, b) => {
    let newStart = clampRegionValue(1 - b, 0);
    let newEnd = clampRegionValue(1 - a, 1);
    if (newEnd < newStart) [newStart, newEnd] = [newEnd, newStart];
    return [newStart, newEnd];
  };

  const [sampleStart, sampleEnd] = toInstrumentRange(start, end);
  const [loopStartConverted, loopEndConverted] = toInstrumentRange(loopStart, loopEnd);

  return {
    sampleStart,
    sampleEnd,
    loopStart: loopStartConverted,
    loopEnd: loopEndConverted,
    loopEnabled: region.loopEnabled,
  };
};

const sliceLabel = (i) => ({ short: `${i + 1}`, full: `${i + 1} ${keyName(noteOfSlice(i))}` });

const RegionStat = ({ label, value, detail }) => (
  <div className="region-value">
    <span className="region-value__label">{label}</span>
    <span className="region-value__primary">{value}</span>
    <span className="region-value__secondary">{detail}</span>
  </div>
);

export const WaveformWorkbench = ({
  instrument,
  buffer,
  readOnly = false,
  onInstrumentChange,
  isPlaying = false,
  onPreviewToggle,
  onPlayPart, // (from, to): places in the recording, 0 to 1
  onMakeChannel, // (cuts): a channel with every piece on its own key
}) => {
  const { t } = useLocale();
  const [activeTool, setActiveTool] = useState('select');
  const [selection, setSelection] = useState(null);
  const [cuts, showCuts] = useState([]);
  const latestCuts = useRef(cuts); // a click cuts and plays at once
  const setCuts = useCallback((next) => {
    latestCuts.current = next;
    showCuts(next);
  }, []);
  useEffect(() => setCuts([]), [buffer, setCuts]);
  const waveformReadOnly = readOnly || !instrument;

  const precomputed = instrument?.precomputed || {};
  const { updateInstrument } = useInstrumentsStore.getState();

  const applyInstrumentChange = useCallback(
    (updates, options = {}) => {
      if (!updates || waveformReadOnly) return;
      if (typeof onInstrumentChange === 'function') {
        onInstrumentChange(updates, options);
      } else if (instrument?.id) {
        updateInstrument(instrument.id, updates, options.serialize ?? false);
      }
    },
    [instrument?.id, onInstrumentChange, updateInstrument, waveformReadOnly]
  );

  const reverse = !!instrument?.precomputed?.reverse;
  const [regionState, setRegionState] = useState(() => {
    const baseRegion = instrument ? buildRegionFromInstrument(instrument) : defaultRegion;
    return normalizeRegion(instrumentRegionToDisplay(baseRegion, reverse));
  });

  useEffect(() => {
    const baseRegion = instrument ? buildRegionFromInstrument(instrument) : defaultRegion;
    setRegionState(normalizeRegion(instrumentRegionToDisplay(baseRegion, reverse)));
  }, [
    instrument?.id,
    instrument?.sampleStart,
    instrument?.sampleEnd,
    instrument?.loopStart,
    instrument?.loopEnd,
    instrument?.loop,
    instrument?.reverse,
    reverse,
  ]);

  const processedBuffer = useMemo(() => {
    const precomputedFlags = instrument?.precomputed || {};
    if (!buffer) return buffer;
    const rawBuffer = buffer.get ? buffer.get() : buffer;
    if (typeof AudioBuffer === 'undefined' || !(rawBuffer instanceof AudioBuffer)) {
      return buffer;
    }

    const { reverse: rev, normalize, reversePolarity } = precomputedFlags;
    if (!rev && !normalize && !reversePolarity) {
      return buffer;
    }

    try {
      const clone = new AudioBuffer({
        length: rawBuffer.length,
        numberOfChannels: rawBuffer.numberOfChannels,
        sampleRate: rawBuffer.sampleRate,
      });

      let peak = 0;
      for (let channel = 0; channel < rawBuffer.numberOfChannels; channel++) {
        const source = rawBuffer.getChannelData(channel);
        const target = clone.getChannelData(channel);
        const lastIndex = source.length - 1;

        if (rev) {
          for (let i = 0; i < source.length; i++) {
            let sample = source[i];
            if (reversePolarity) sample = -sample;
            const writeIndex = lastIndex - i;
            target[writeIndex] = sample;
            const abs = Math.abs(sample);
            if (abs > peak) peak = abs;
          }
        } else {
          for (let i = 0; i < source.length; i++) {
            let sample = source[i];
            if (reversePolarity) sample = -sample;
            target[i] = sample;
            const abs = Math.abs(sample);
            if (abs > peak) peak = abs;
          }
        }
      }

      if (normalize && peak > 0) {
        const gain = 1 / peak;
        for (let channel = 0; channel < clone.numberOfChannels; channel++) {
          const target = clone.getChannelData(channel);
          for (let i = 0; i < target.length; i++) {
            target[i] *= gain;
          }
        }
      }

      return clone;
    } catch (error) {
      console.warn('[WaveformWorkbench] Buffer processing failed', error);
      return buffer;
    }
  }, [buffer, instrument?.precomputed]);

  const displayBuffer = processedBuffer || buffer;

  const bufferDuration = useMemo(() => {
    if (!displayBuffer) return 0;
    if (typeof displayBuffer.duration === 'number') return displayBuffer.duration;
    if (typeof displayBuffer.get === 'function') {
      const audioBuffer = displayBuffer.get();
      if (audioBuffer) return audioBuffer.duration;
    }
    return 0;
  }, [displayBuffer]);

  const selectionNormalized = useMemo(() => {
    if (!selection) return null;
    const start = clamp01(Math.min(selection.start, selection.end));
    const end = clamp01(Math.max(selection.start, selection.end));
    if (!Number.isFinite(start) || !Number.isFinite(end) || end - start < MIN_WINDOW / 2) {
      return null;
    }
    return { start, end, type: selection.type };
  }, [selection]);

  const selectionDuration = selectionNormalized
    ? (selectionNormalized.end - selectionNormalized.start) * bufferDuration
    : 0;
  const trimDuration = (regionState.end - regionState.start) * bufferDuration;
  const loopDuration = (regionState.loopEnd - regionState.loopStart) * bufferDuration;

  const onPrecomputedChange = (param, value) => {
    if (waveformReadOnly) return;
    const newPrecomputed = { ...(instrument?.precomputed || {}), [param]: value };
    applyInstrumentChange({ precomputed: newPrecomputed }, { serialize: true });
  };

  const handleRegionChange = useCallback(
    (updates) => {
      const changedKeys = Object.keys(updates || {});
      setRegionState((prev) => {
        const next = normalizeRegion({ ...prev, ...updates }, changedKeys);
        const numericKeys = ['start', 'end', 'loopStart', 'loopEnd'];
        const hasNumericDiff = numericKeys.some(
          (key) => Math.abs(next[key] - prev[key]) > 0.0005
        );
        const loopToggleChanged = next.loopEnabled !== prev.loopEnabled;

        if ((hasNumericDiff || loopToggleChanged) && !waveformReadOnly) {
          const instrumentValues = displayRegionToInstrument(next, reverse);
          applyInstrumentChange({
            sampleStart: instrumentValues.sampleStart,
            sampleEnd: instrumentValues.sampleEnd,
            loopStart: instrumentValues.loopStart,
            loopEnd: instrumentValues.loopEnd,
            loop: instrumentValues.loopEnabled,
          });
        }

        return next;
      });
    },
    [applyInstrumentChange, waveformReadOnly, reverse]
  );

  const handleSelectionChange = useCallback((region) => {
    setSelection(region);
  }, []);

  const handleApplySelectionToTrim = useCallback(() => {
    if (!selectionNormalized || waveformReadOnly) return;
    handleRegionChange({
      start: selectionNormalized.start,
      end: selectionNormalized.end,
    });
  }, [handleRegionChange, selectionNormalized, waveformReadOnly]);

  const handleApplySelectionToLoop = useCallback(() => {
    if (!selectionNormalized || waveformReadOnly) return;
    handleRegionChange({
      loopStart: selectionNormalized.start,
      loopEnd: selectionNormalized.end,
      loopEnabled: true,
    });
  }, [handleRegionChange, selectionNormalized, waveformReadOnly]);

  const handleResetTrim = () => {
    if (waveformReadOnly) return;
    handleRegionChange({ start: 0, end: 1 });
  };

  const handleResetLoop = () => {
    if (waveformReadOnly) return;
    handleRegionChange({
      loopStart: regionState.start,
      loopEnd: regionState.end,
    });
  };

  const pieces = sliceWindows({ slices: cuts });
  const playPiece = (place) => {
    const piece = sliceWindows({ slices: latestCuts.current }).find((x) => place >= x.start && place < x.end);
    if (piece) onPlayPart?.(piece.start, piece.end);
  };
  const cutAtHits = () => {
    const raw = displayBuffer?.get ? displayBuffer.get() : displayBuffer;
    if (raw) setCuts(detectSlices(raw));
  };

  const handleToolbarAction = (action) => {
    if (action === 'trim') {
      handleApplySelectionToTrim();
    } else if (action === 'delete') {
      setSelection(null);
    }
  };

  const handleLoopToggle = () => {
    if (waveformReadOnly) return;
    handleRegionChange({ loopEnabled: !regionState.loopEnabled });
  };

  const tools = {
    select: activeTool === 'select',
    slice: activeTool === 'slice',
    loop: activeTool === 'loop',
  };

  return (
    <div className="waveform-workbench">
      {/* Unified Studio Toolbar (Preview + Tools + DSP Switches + Trim/Clear) */}
      <WaveformToolbar
        activeTool={activeTool}
        onToolChange={setActiveTool}
        onAction={handleToolbarAction}
        precomputed={precomputed}
        onPrecomputedChange={onPrecomputedChange}
        hasSelection={Boolean(selectionNormalized)}
        readOnly={waveformReadOnly}
        isPlaying={isPlaying}
        onPreviewToggle={onPreviewToggle}
      />

      {/* Active Selection Quick Strip */}
      {selectionNormalized && (
        <div className="selection-hint">
          <div className="selection-hint__info">
            <span className="selection-hint__label">{t('sampleEd.selection')}</span>
            <strong className="selection-hint__value">{formatSeconds(selectionDuration)}</strong>
            <span className="selection-hint__meta">
              {formatPercent(selectionNormalized.end - selectionNormalized.start)}
            </span>
          </div>
          <div className="selection-hint__actions">
            <button type="button" onClick={handleApplySelectionToTrim} disabled={waveformReadOnly}>
              {t('sampleEd.setWindow')}
            </button>
            <button type="button" onClick={handleApplySelectionToLoop} disabled={waveformReadOnly}>
              {t('sampleEd.setLoop')}
            </button>
          </div>
        </div>
      )}

      {/* What the slice tool does, and what it has made */}
      {activeTool === 'slice' && onMakeChannel && (
        <div className="selection-hint">
          <div className="selection-hint__info">
            <span className="selection-hint__label">{t('sampleEd.slices')}</span>
            {pieces.length > 0 && <strong className="selection-hint__value">{pieces.length}</strong>}
            <span className="selection-hint__meta">{t(pieces.length ? 'sampleEd.sliceHint' : 'sampleEd.sliceStart')}</span>
          </div>
          <div className="selection-hint__actions">
            <button type="button" onClick={cutAtHits}>{t('sampleEd.autoSlice')}</button>
            <button type="button" onClick={() => setCuts([])} disabled={!pieces.length}>{t('sampleEd.clearSlices')}</button>
            <button type="button" onClick={() => onMakeChannel(cuts)} disabled={!pieces.length}>{t('sampleEd.makeChannel')}</button>
          </div>
        </div>
      )}

      {/* HERO WAVEFORM CANVAS (Front & Center) */}
      <div className="waveform-workbench__canvas">
        {displayBuffer ? (
          <WaveformV3
            buffer={displayBuffer}
            tools={tools}
            onSelectionChange={handleSelectionChange}
            onRegionChange={handleRegionChange}
            regionControls={regionState}
            selectedRegion={selection}
            isReadOnly={waveformReadOnly}
            slices={cuts}
            sliceLabel={sliceLabel}
            onSlicesChange={(points) => setCuts(cleanSlices(points, bufferDuration))}
            onSliceAudition={playPiece}
          />
        ) : (
          <div className="waveform-workbench__placeholder">
            <ImageOff size={40} />
            <p>{t('sampleEd.noWave')}</p>
          </div>
        )}
      </div>

      {/* Compact Playback Window & Loop Region Telemetry Strip (Below Waveform) */}
      {!readOnly && (
        <div className="waveform-region-panel">
          <section className="region-card">
            <header className="region-card__header">
              <div>
                <span className="region-card__title">{t('sampleEd.playbackWindow')}</span>
                <span className="region-card__subtitle">{t('sampleEd.playbackSub')}</span>
              </div>
              <div className="region-card__toggle-group">
                {selectionNormalized && (
                  <button
                    type="button"
                    className="region-card__icon-btn"
                    onClick={handleApplySelectionToTrim}
                    disabled={waveformReadOnly}
                  >
                    {t('sampleEd.applySel')}
                  </button>
                )}
                <button
                  type="button"
                  className="region-card__icon-btn"
                  onClick={handleResetTrim}
                  disabled={waveformReadOnly}
                >
                  <RefreshCcw size={12} />
                  {t('sampleEd.reset')}
                </button>
              </div>
            </header>
            <div className="region-card__grid">
              <RegionStat
                label={t('sampleEd.start')}
                value={formatPercent(regionState.start)}
                detail={formatSeconds(regionState.start * bufferDuration)}
              />
              <RegionStat
                label={t('sampleEd.end')}
                value={formatPercent(regionState.end)}
                detail={formatSeconds(regionState.end * bufferDuration)}
              />
              <RegionStat
                label={t('sampleEd.length')}
                value={formatSeconds(trimDuration)}
                detail={formatPercent(regionState.end - regionState.start)}
              />
            </div>
          </section>

          <section className="region-card">
            <header className="region-card__header">
              <div>
                <span className="region-card__title">{t('sampleEd.loopRegion')}</span>
                <span className="region-card__subtitle">{t('sampleEd.loopSub')}</span>
              </div>
              <div className="region-card__toggle-group">
                <button
                  type="button"
                  className={`pill-toggle ${regionState.loopEnabled ? 'pill-toggle--active' : ''}`}
                  onClick={handleLoopToggle}
                  disabled={waveformReadOnly}
                >
                  <Repeat size={11} />
                  <span>{regionState.loopEnabled ? t('sampleEd.loopOn') : t('sampleEd.loopOff')}</span>
                </button>
                <button
                  type="button"
                  className="region-card__icon-btn"
                  onClick={handleResetLoop}
                  disabled={waveformReadOnly}
                >
                  <RefreshCcw size={12} />
                  {t('sampleEd.snapWindow')}
                </button>
              </div>
            </header>
            <div className="region-card__grid">
              <RegionStat
                label={t('sampleEd.loopIn')}
                value={formatPercent(regionState.loopStart)}
                detail={formatSeconds(regionState.loopStart * bufferDuration)}
              />
              <RegionStat
                label={t('sampleEd.loopOut')}
                value={formatPercent(regionState.loopEnd)}
                detail={formatSeconds(regionState.loopEnd * bufferDuration)}
              />
              <RegionStat
                label={t('sampleEd.length')}
                value={formatSeconds(loopDuration)}
                detail={formatPercent(regionState.loopEnd - regionState.loopStart)}
              />
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
