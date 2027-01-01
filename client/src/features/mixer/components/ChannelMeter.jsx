/**
 * CHANNEL METER
 *
 * Real-time dB level meter with peak/RMS visualization
 * - Peak level (bright bar)
 * - RMS level (darker, average)
 * - Peak hold indicator (holds for 2 seconds)
 * - Ghost trail effect (fades over 300ms)
 * - Color coded: Green (-∞ to -18dB), Yellow (-18 to -6dB), Orange (-6 to 0dB), Red (0dB+)
 *
 * PERFORMANCE OPTIMIZATION:
 * - Uses centralized MeterService (single RAF loop for ALL meters)
 * - No per-component requestAnimationFrame
 * - Batch processing in service layer
 * - Memory pooling for analyzer buffers
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { meterService } from '@/lib/services/MeterService';
import { canvasWorkerBridge, supportsOffscreenCanvas } from '@/lib/rendering/worker/CanvasWorkerBridge';
import { useThemeStore } from '@/store/useThemeStore';
import { useLocale } from '@/store/useLocaleStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { dbToPosition } from '@/lib/utils/levelScale';
import './ChannelMeter.css';

const DEFAULT_WIDTH = 60;
const DEFAULT_HEIGHT = 180;
const UI_UPDATE_INTERVAL = 50;
const PEAK_HOLD_DURATION = 2000;
const SCALE_TICKS = [12, 6, 3, 0, -3, -6, -12, -18, -24, -30, -36, -42, -48, -54, -60];
const LABELED_SCALE_TICKS = new Set([12, 6, 3, 0, -3, -6, -12, -24, -36, -48, -60]);

const dbToPercent = (db) => dbToPosition(db) * 100;

const getColor = (db) => {
  if (db > 0) return '#ef4444';
  if (db > -6) return '#f59e0b';
  if (db > -18) return '#eab308';
  return '#22c55e';
};

const formatDb = (value) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-∞';
  if (value <= -59.5) return '-∞';
  const rounded = value.toFixed(1);
  return value > 0 ? `+${rounded}` : rounded;
};

const readPaletteFromTheme = () => {
  if (typeof window === 'undefined') return null;
  const root = getComputedStyle(document.documentElement);
  const read = (token, fallback) => root.getPropertyValue(token)?.trim() || fallback;
  return {
    background: read('--zenith-bg-secondary', '#05080f'),
    rail: read('--zenith-bg-tertiary', '#0e141f'),
    grid: read('--zenith-border-subtle', 'rgba(255,255,255,0.1)'),
    safe: read('--zenith-success', '#22c55e'),
    warn: read('--zenith-warning', '#eab308'),
    hot: read('--zenith-accent-warm', '#f59e0b'),
    clip: read('--zenith-error', '#ef4444'),
    text: read('--zenith-text-secondary', 'rgba(255,255,255,0.65)'),
    ink: read('--zenith-text-primary-rgb', '242, 239, 234'),
    lift: read('--zenith-lift-rgb', '255, 255, 255'),
    shade: Number(read('--zenith-shade', '1'))
  };
};

/** The highest peak since it was pressed, the song was started or another channel is shown: one look after the chorus is enough. */
function useTopPeak(trackId) {
  const top = useRef(-60);
  const [shown, setShown] = useState(-60);
  const forget = useCallback(() => { top.current = meterService.getCurrentValue(trackId).now ?? -60; setShown(top.current); }, [trackId]);
  const note = useCallback(({ peak, now = peak }) => { if (now > top.current) top.current = now; }, []); // not the bar, which falls slowly
  const show = useCallback(() => setShown(top.current), []);
  useEffect(forget, [forget]);
  useEffect(() => usePlaybackStore.subscribe((now, before) => { if (now.isPlaying && !before.isPlaying) forget(); }), [forget]);
  return { shown, note, show, forget };
}

function Telemetry({ peak, rms, crest, onForget, legacy = false }) {
  const { t } = useLocale();
  return (
    <div className={`channel-meter__telemetry-panel ${legacy ? 'channel-meter__telemetry-panel--legacy' : ''}`}>
      <button type="button" className="channel-meter__telemetry-chip channel-meter__telemetry-chip--peak" onClick={onForget} title={t('mixer.meter.peak')} aria-label={`${t('mixer.meter.peak')}: ${formatDb(peak)}`}>
        <span className="channel-meter__telemetry-label">PK</span>
        <strong style={peak > 0 ? { color: 'var(--zenith-error)' } : undefined}>{formatDb(peak)}</strong>
      </button>
      <div className="channel-meter__telemetry-chip channel-meter__telemetry-chip--rms" title={t('mixer.meter.rms')}>
        <span className="channel-meter__telemetry-label">RMS</span>
        <strong>{formatDb(rms)}</strong>
      </div>
      <div className="channel-meter__telemetry-chip channel-meter__telemetry-chip--dyn" title={t('mixer.meter.dyn')}>
        <span className="channel-meter__telemetry-label">DYN</span>
        <strong>{crest.toFixed(1)}</strong>
      </div>
    </div>
  );
}

const ChannelMeterWorkerImpl = ({ trackId, isVisible, themeToken, className = '' }) => {
  const canvasRef = useRef(null);
  const surfaceIdRef = useRef(null);
  const unsubscribeRef = useRef(null);
  const resizeObserverRef = useRef(null);
  const throttleRef = useRef(null);
  const lastLevelsRef = useRef({ peak: -60, rms: -60 });
  const cleanupTimerRef = useRef(null);
  const lastTrackIdRef = useRef(trackId);
  const clipPulseTimeoutRef = useRef(null);

  const [uiLevels, setUiLevels] = useState({
    peak: -60,
    rms: -60,
    clip: false,
    crest: 0
  });
  const [clipPulse, setClipPulse] = useState(false);
  const { shown: topPeak, note: noteTop, show: showTop, forget: forgetTop } = useTopPeak(trackId);

  useEffect(() => {
    if (isVisible) return;
    setUiLevels({ peak: -60, rms: -60, clip: false });
    setClipPulse(false);
  }, [isVisible]);

  useEffect(() => {
    return () => {
      if (clipPulseTimeoutRef.current) {
        clearTimeout(clipPulseTimeoutRef.current);
        clipPulseTimeoutRef.current = null;
      }
    };
  }, []);

  const triggerClipPulse = () => {
    if (clipPulseTimeoutRef.current) {
      clearTimeout(clipPulseTimeoutRef.current);
    }
    setClipPulse(true);
    clipPulseTimeoutRef.current = setTimeout(() => {
      setClipPulse(false);
      clipPulseTimeoutRef.current = null;
    }, 650);
  };

  const destroySurface = () => {
    if (surfaceIdRef.current) {
      canvasWorkerBridge.destroySurface(surfaceIdRef.current);
      surfaceIdRef.current = null;
    }
    if (resizeObserverRef.current) {
      resizeObserverRef.current.disconnect();
      resizeObserverRef.current = null;
    }
  };

  const scheduleDestroySurface = () => {
    if (cleanupTimerRef.current) {
      cancelAnimationFrame(cleanupTimerRef.current);
    }
    cleanupTimerRef.current = requestAnimationFrame(() => {
      cleanupTimerRef.current = null;
      destroySurface();
    });
  };

  const cancelScheduledDestroy = () => {
    if (cleanupTimerRef.current) {
      cancelAnimationFrame(cleanupTimerRef.current);
      cleanupTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!supportsOffscreenCanvas || !isVisible) {
      if (unsubscribeRef.current) {
        unsubscribeRef.current();
        unsubscribeRef.current = null;
      }
      scheduleDestroySurface();
      if (unsubscribeRef.current) {
        unsubscribeRef.current();
        unsubscribeRef.current = null;
      }
      return;
    }

    cancelScheduledDestroy();
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (!surfaceIdRef.current) {
      const surfaceId = canvasWorkerBridge.registerSurface(canvas, 'mixerMeter', {
        width: canvas.clientWidth || DEFAULT_WIDTH,
        height: canvas.clientHeight || DEFAULT_HEIGHT,
        devicePixelRatio: window.devicePixelRatio || 1,
        palette: readPaletteFromTheme()
      });
      surfaceIdRef.current = surfaceId;

      const sendDimensions = () => {
        if (!surfaceIdRef.current) return;
        canvasWorkerBridge.updateSurface(surfaceIdRef.current, {
          width: canvas.clientWidth || DEFAULT_WIDTH,
          height: canvas.clientHeight || DEFAULT_HEIGHT,
          devicePixelRatio: window.devicePixelRatio || 1
        });
      };

      sendDimensions();

      const resizeObserver = new ResizeObserver(sendDimensions);
      resizeObserver.observe(canvas);
      resizeObserverRef.current = resizeObserver;
    }

    const pushLevels = () => {
      if (!surfaceIdRef.current) return;
      canvasWorkerBridge.updateSurface(surfaceIdRef.current, {
        levels: {
          peak: lastLevelsRef.current.peak,
          rms: lastLevelsRef.current.rms,
          left: lastLevelsRef.current.left,
          right: lastLevelsRef.current.right,
          timestamp: performance.now()
        }
      });
    };

    const handleLevels = (levels) => {
      lastLevelsRef.current = levels;
      noteTop(levels);
      if (throttleRef.current) return;

      throttleRef.current = setTimeout(() => {
        throttleRef.current = null;
        pushLevels();
        const peak = lastLevelsRef.current.peak;
        const rms = lastLevelsRef.current.rms;
        const crest = Math.max(0, Math.max(-60, peak) - Math.max(-60, rms));
        // A channel passes on more than 0 dBFS unharmed; behind the master it is cut
        const clip = trackId === 'master' && peak > 0;
        setUiLevels({ peak, rms, clip, crest });
        showTop();
        if (clip) {
          triggerClipPulse();
        }
      }, UI_UPDATE_INTERVAL);
    };

    if (!unsubscribeRef.current || lastTrackIdRef.current !== trackId) {
      if (unsubscribeRef.current) {
        unsubscribeRef.current();
      }
      unsubscribeRef.current = meterService.subscribe(trackId, handleLevels);
      lastTrackIdRef.current = trackId;
    }

    return () => {
      if (throttleRef.current) {
        clearTimeout(throttleRef.current);
        throttleRef.current = null;
      }
      if (unsubscribeRef.current) {
        unsubscribeRef.current();
        unsubscribeRef.current = null;
      }
      scheduleDestroySurface();
    };
  }, [trackId, isVisible, noteTop, showTop]);

  useEffect(() => {
    if (!supportsOffscreenCanvas) return;
    if (!surfaceIdRef.current) return;
    canvasWorkerBridge.updateSurface(surfaceIdRef.current, {
      palette: readPaletteFromTheme()
    });
  }, [themeToken]);

  const classes = ['channel-meter', 'channel-meter--worker', className].filter(Boolean).join(' ');

  return (
    <div className={classes}>
      <div className="channel-meter__frame">
        <canvas ref={canvasRef} className="channel-meter__canvas" />
        <div className="channel-meter__glass" />
        <div className={`channel-meter__clip-indicator ${clipPulse ? 'is-active' : ''}`}>
          CLIP
        </div>
      </div>
      <Telemetry peak={topPeak} rms={uiLevels.rms} crest={uiLevels.crest || 0} onForget={forgetTop} />
    </div>
  );
};

const ChannelMeterLegacy = ({ trackId, isVisible = true, className = '' }) => {
  const [meterData, setMeterData] = useState({ peak: -60, rms: -60 });
  const [peakHold, setPeakHold] = useState(-60);
  const [ghostTrail, setGhostTrail] = useState(-60);
  const [clipPulse, setClipPulse] = useState(false);

  const { shown: topPeak, note: noteTop, show: showTop, forget: forgetTop } = useTopPeak(trackId);
  const peakHoldTimeRef = useRef(0);
  const ghostTrailTimeRef = useRef(0);
  const uiUpdateTimerRef = useRef(null);
  const clipTimerRef = useRef(null);

  const peakHoldRef = useRef(-60);
  const ghostTrailRef = useRef(-60);
  peakHoldRef.current = peakHold;
  ghostTrailRef.current = ghostTrail;

  useEffect(() => {
    if (!isVisible) return () => { };

    const PEAK_HOLD_DURATION = 2000;
    const GHOST_FADE_DURATION = 300;

    const unsubscribe = meterService.subscribe(trackId, (levels) => {
      const timestamp = performance.now();
      noteTop(levels);

      if (uiUpdateTimerRef.current) return;

      uiUpdateTimerRef.current = setTimeout(() => {
        uiUpdateTimerRef.current = null;
        setMeterData(levels);
        showTop();

        if (levels.peak > peakHoldRef.current || timestamp - peakHoldTimeRef.current > PEAK_HOLD_DURATION) {
          setPeakHold(levels.peak);
          peakHoldTimeRef.current = timestamp;
        }

        if (levels.peak > ghostTrailRef.current) {
          setGhostTrail(levels.peak);
          ghostTrailTimeRef.current = timestamp;
        } else if (timestamp - ghostTrailTimeRef.current > GHOST_FADE_DURATION) {
          const fadeProgress = (timestamp - ghostTrailTimeRef.current - GHOST_FADE_DURATION) / 200;
          setGhostTrail(Math.max(-60, ghostTrailRef.current - (fadeProgress * 60)));
        }

        if (trackId === 'master' && levels.peak > 0) {
          if (clipTimerRef.current) {
            clearTimeout(clipTimerRef.current);
          }
          setClipPulse(true);
          clipTimerRef.current = setTimeout(() => {
            setClipPulse(false);
            clipTimerRef.current = null;
          }, 650);
        }
      }, UI_UPDATE_INTERVAL);
    });

    return () => {
      unsubscribe();
      if (uiUpdateTimerRef.current) {
        clearTimeout(uiUpdateTimerRef.current);
      }
      if (clipTimerRef.current) {
        clearTimeout(clipTimerRef.current);
        clipTimerRef.current = null;
      }
      uiUpdateTimerRef.current = null;
    };
  }, [trackId, isVisible, noteTop, showTop]);

  const peakPercent = useMemo(() => dbToPercent(meterData.peak), [meterData.peak]);
  const rmsPercent = useMemo(() => dbToPercent(meterData.rms), [meterData.rms]);
  const peakHoldPercent = useMemo(() => dbToPercent(peakHold), [peakHold]);
  const ghostTrailPercent = useMemo(() => dbToPercent(ghostTrail), [ghostTrail]);
  const crestValue = useMemo(() => Math.max(0, Math.max(-60, meterData.peak) - Math.max(-60, meterData.rms)), [meterData.peak, meterData.rms]);

  const peakColor = useMemo(() => getColor(meterData.peak), [meterData.peak]);
  const rmsColor = useMemo(() => getColor(meterData.rms), [meterData.rms]);
  const peakHoldColor = useMemo(() => getColor(peakHold), [peakHold]);

  const classes = ['channel-meter', className].filter(Boolean).join(' ');

  return (
    <div className={classes}>
      <div className="channel-meter__bar">
        <div className={`channel-meter__clip-indicator ${clipPulse ? 'is-active' : ''}`}>
          CLIP
        </div>
        {ghostTrailPercent > 0 && (
          <div
            className="channel-meter__ghost"
            style={{
              transform: `scaleY(${ghostTrailPercent / 100})`,
              transformOrigin: 'bottom',
              height: '100%',
              backgroundColor: peakColor,
              opacity: 0.15
            }}
          />
        )}
        <div
          className="channel-meter__rms"
          style={{
            transform: `scaleY(${rmsPercent / 100})`,
            transformOrigin: 'bottom',
            height: '100%',
            backgroundColor: rmsColor,
            opacity: 0.4
          }}
        />
        <div
          className="channel-meter__peak"
          style={{
            transform: `scaleY(${peakPercent / 100})`,
            transformOrigin: 'bottom',
            height: '100%',
            backgroundColor: peakColor,
            boxShadow: `0 0 4px ${peakColor}`
          }}
        />
        {peakHoldPercent > 0 && (
          <div
            className="channel-meter__peak-hold"
            style={{
              bottom: `${peakHoldPercent}%`, // Keep bottom for hold line (it's absolute)
              backgroundColor: peakHoldColor,
              boxShadow: `0 0 3px ${peakHoldColor}`
            }}
          />
        )}
      </div>
      <div className="channel-meter__scale">
        {SCALE_TICKS.map((db, i) => {
          const percent = dbToPercent(db);
          // Reduce DOM weight: only render labeled ticks or significantly spaced ones
          const isLabeled = LABELED_SCALE_TICKS.has(db);
          if (!isLabeled && i % 2 !== 0 && percent < 10) return null;

          return (
            <div
              key={`legacy-scale-${db}`}
              className={`channel-meter__scale-mark ${isLabeled ? 'channel-meter__scale-mark--label' : ''}`}
              style={{ bottom: `${percent}%` }}
            >
              {isLabeled && <span>{db > 0 ? `+${db}` : db}</span>}
            </div>
          );
        })}
      </div>
      <Telemetry legacy peak={topPeak} rms={meterData.rms} crest={crestValue} onForget={forgetTop} />
    </div>
  );
};

export const ChannelMiniMeter = ({ trackId, isVisible = true }) => {
  const rmsRef = useRef(null);
  const leftRef = useRef(null);
  const rightRef = useRef(null);
  const holdRef = useRef(null);

  // Refs for current state to avoid closure staleness without re-renders
  const stateRef = useRef({
    peak: -60,
    rms: -60,
    peakHold: -60,
    holdTimestamp: 0
  });

  const tickPercents = useMemo(
    () => SCALE_TICKS.map(dbToPercent),
    []
  );

  useEffect(() => {
    if (!isVisible || !trackId) return () => { };

    // Reset visual state when becoming visible or track changes
    if (rmsRef.current) rmsRef.current.style.transform = 'scaleY(0)';
    for (const side of [leftRef, rightRef]) if (side.current) side.current.style.transform = 'scaleY(0)';
    if (holdRef.current) holdRef.current.style.bottom = '0%';

    // Reset internal state
    stateRef.current = {
      peak: -60,
      rms: -60,
      peakHold: -60,
      holdTimestamp: 0
    };

    let animationFrameId;
    let lastUpdate = 0;

    const updateVisuals = (levels) => {
      const now = performance.now();

      // Throttle visual updates to ~30fps (33ms) to save main thread
      if (now - lastUpdate < 33) {
        return;
      }
      lastUpdate = now;

      // Calculate Hold
      if (levels.peak > stateRef.current.peakHold || now - stateRef.current.holdTimestamp > PEAK_HOLD_DURATION) {
        stateRef.current.peakHold = levels.peak;
        stateRef.current.holdTimestamp = now;
      }

      // Update State
      stateRef.current.peak = levels.peak;
      stateRef.current.rms = levels.rms;

      // Update DOM directly with Transforms for performance
      if (rmsRef.current) {
        rmsRef.current.style.transform = `scaleY(${dbToPercent(levels.rms) / 100})`;
        rmsRef.current.style.backgroundColor = getColor(levels.rms);
      }
      for (const [side, level] of [[leftRef, levels.left], [rightRef, levels.right]]) {
        if (!side.current) continue;
        side.current.style.transform = `scaleY(${dbToPercent(level) / 100})`;
        side.current.style.backgroundColor = getColor(level);
      }
      if (holdRef.current) {
        const holdPercent = dbToPercent(stateRef.current.peakHold);
        holdRef.current.style.bottom = `${holdPercent}%`;
        holdRef.current.style.backgroundColor = getColor(stateRef.current.peakHold);
        // Hide hold if it's at the bottom
        holdRef.current.style.display = holdPercent <= 0 ? 'none' : 'block';
      }
    };

    const unsubscribe = meterService.subscribe(trackId, updateVisuals);

    return () => {
      unsubscribe();
      if (animationFrameId) {
        cancelAnimationFrame(animationFrameId);
      }
    };
  }, [trackId, isVisible]);

  return (
    <div className="channel-mini-meter" data-track={trackId}>
      <div className="channel-mini-meter__grid">
        {tickPercents.map((percent, index) => (
          <div
            key={`${percent}-${index}`}
            className="channel-mini-meter__tick"
            style={{ bottom: `${percent}%` }}
          />
        ))}
      </div>
      <div className="channel-mini-meter__rail">
        <div
          ref={rmsRef}
          className="channel-mini-meter__rms"
          style={{ height: '100%', transform: 'scaleY(0)', transformOrigin: 'bottom' }}
        />
        {[leftRef, rightRef].map((side, i) => (
          <div
            key={i}
            ref={side}
            className={`channel-mini-meter__peak ${i ? 'channel-mini-meter__peak--right' : ''}`}
            style={{ height: '100%', transform: 'scaleY(0)', transformOrigin: 'bottom' }}
          />
        ))}
        <div
          ref={holdRef}
          className="channel-mini-meter__hold"
          style={{ bottom: '0%', display: 'none' }}
        />
      </div>
    </div>
  );
};

const ChannelMeterComponent = ({ trackId, isVisible = true, className = '' }) => {
  const activeThemeId = useThemeStore(state => state.activeThemeId);

  if (supportsOffscreenCanvas) {
    return (
      <ChannelMeterWorkerImpl
        trackId={trackId}
        isVisible={isVisible}
        themeToken={activeThemeId}
        className={className}
      />
    );
  }

  return (
    <ChannelMeterLegacy
      trackId={trackId}
      isVisible={isVisible}
      className={className}
    />
  );
};

export const ChannelMeterMemo = React.memo(ChannelMeterComponent, (prevProps, nextProps) => {
  return (
    prevProps.trackId === nextProps.trackId &&
    prevProps.isVisible === nextProps.isVisible &&
    prevProps.className === nextProps.className
  );
});

export default ChannelMeterMemo;
export const ChannelMeter = ChannelMeterComponent;
