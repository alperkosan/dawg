/**
 * PerformanceOverlay - Real-time Performance Monitor UI
 *
 * Displays live CPU, memory, active voices, instruments, effects,
 * real AudioContext latency, sample rate, and actionable warnings.
 *
 * Toggle by clicking the TopToolbar CPU meter or pressing Ctrl+Shift+M.
 */

import React, { useState, useEffect } from 'react';
import { Activity, AlertTriangle, RotateCcw, X } from 'lucide-react';
import EventBus from '@/lib/core/EventBus';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { useLocale } from '@/store/useLocaleStore';
import './PerformanceOverlay.css';

export function PerformanceOverlay({ performanceMonitor }) {
  const { locale } = useLocale();
  const isTr = locale === 'tr';

  const [visible, setVisible] = useState(false);
  const [metrics, setMetrics] = useState(null);
  const [warnings, setWarnings] = useState([]);

  const readCurrentSnapshot = () => {
    const monitor = performanceMonitor || AudioEngineGlobal.get()?.performanceService;
    if (monitor?.getMetrics) {
      setMetrics(monitor.getMetrics());
      if (monitor.getWarnings) {
        setWarnings(monitor.getWarnings());
      }
    }
  };

  useEffect(() => {
    const handleUpdate = (newMetrics) => {
      setMetrics(newMetrics);
    };

    const handleWarnings = (newWarnings) => {
      setWarnings(Array.isArray(newWarnings) ? newWarnings : []);
    };

    const handleToggle = () => {
      setVisible((prev) => {
        const next = !prev;
        if (next) {
          readCurrentSnapshot();
        }
        EventBus.emit('ui:performance-overlay-state', next);
        return next;
      });
    };

    EventBus.on('PERFORMANCE_UPDATE', handleUpdate);
    EventBus.on('PERFORMANCE_WARNING', handleWarnings);
    EventBus.on('ui:toggle-performance-overlay', handleToggle);

    return () => {
      EventBus.off('PERFORMANCE_UPDATE', handleUpdate);
      EventBus.off('PERFORMANCE_WARNING', handleWarnings);
      EventBus.off('ui:toggle-performance-overlay', handleToggle);
    };
  }, [performanceMonitor]);

  const handleClose = () => {
    setVisible(false);
    EventBus.emit('ui:performance-overlay-state', false);
  };

  const handleResetPeak = () => {
    const monitor = performanceMonitor || AudioEngineGlobal.get()?.performanceService;
    monitor?.resetMetrics?.();
    readCurrentSnapshot();
  };

  if (!visible) {
    return null;
  }

  const m = metrics || {
    cpuUsage: 0,
    cpuAverage: 0,
    cpuPeak: 0,
    memoryUsed: 0,
    memoryTotal: 0,
    memoryPercent: 0,
    memorySupported: false,
    activeVoices: 0,
    maxVoices: 32,
    activeInstruments: 0,
    activeEffects: 0,
    bypassedEffects: 0,
    audioLatency: 0,
    sampleRate: 48000,
    contextState: 'suspended',
    sessionDuration: 0,
  };

  const cpuStatus = getStatus(m.cpuUsage, 65, 85);
  const memoryStatus = getStatus(m.memoryPercent, 70, 85);
  const engineStateLabel = m.contextState === 'running'
    ? (isTr ? 'Aktif' : 'Running')
    : (isTr ? 'Beklemede' : 'Suspended');

  return (
    <aside className="performance-overlay" role="dialog" aria-label={isTr ? 'Performans Monitörü' : 'Performance Monitor'}>
      <div className="performance-overlay__header">
        <div className="performance-overlay__title">
          <Activity size={14} className="performance-overlay__title-icon" />
          <h3>{isTr ? 'Performans Monitörü' : 'Performance Monitor'}</h3>
        </div>
        <div className="performance-overlay__actions">
          <button
            type="button"
            className="performance-overlay__icon-btn"
            onClick={handleResetPeak}
            title={isTr ? 'Tepe değerini sıfırla' : 'Reset peak'}
          >
            <RotateCcw size={13} />
          </button>
          <button
            type="button"
            className="performance-overlay__icon-btn"
            onClick={handleClose}
            title={isTr ? 'Kapat (Ctrl+Shift+M)' : 'Close (Ctrl+Shift+M)'}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="performance-overlay__content">
        {/* CPU */}
        <div className="performance-metric">
          <div className="performance-metric__row">
            <span className="performance-metric__label">{isTr ? 'İşlemci (CPU)' : 'CPU Load'}</span>
            <span className="performance-metric__meta">
              {isTr ? 'Ort' : 'Avg'}: {Math.round(m.cpuAverage || 0)}% · {isTr ? 'Tepe' : 'Peak'}: {Math.round(m.cpuPeak || 0)}%
            </span>
          </div>
          <div className={`performance-bar performance-bar--${cpuStatus}`}>
            <div
              className="performance-bar__fill"
              style={{ width: `${Math.min(100, Math.round(m.cpuUsage || 0))}%` }}
            />
            <span className="performance-bar__text">{Math.round(m.cpuUsage || 0)}%</span>
          </div>
        </div>

        {/* Memory */}
        <div className="performance-metric">
          <div className="performance-metric__row">
            <span className="performance-metric__label">
              {isTr ? 'Bellek (JS Heap)' : 'Memory (JS Heap)'}
              {!m.memorySupported && (isTr ? ' · tahmini' : ' · est.')}
            </span>
            <span className="performance-metric__meta">
              {m.memoryUsed} MB / {m.memoryTotal} MB
            </span>
          </div>
          <div className={`performance-bar performance-bar--${memoryStatus}`}>
            <div
              className="performance-bar__fill"
              style={{ width: `${Math.min(100, m.memoryPercent || 0)}%` }}
            />
            <span className="performance-bar__text">{m.memoryPercent || 0}%</span>
          </div>
        </div>

        {/* Activity Grid */}
        <div className="performance-stats">
          <div className="performance-stat">
            <span className="performance-stat__label">{isTr ? 'Aktif Ses' : 'Voices'}</span>
            <span className="performance-stat__value">{m.activeVoices} / {m.maxVoices}</span>
          </div>
          <div className="performance-stat">
            <span className="performance-stat__label">{isTr ? 'Enstrüman' : 'Instruments'}</span>
            <span className="performance-stat__value">{m.activeInstruments}</span>
          </div>
          <div className="performance-stat">
            <span className="performance-stat__label">{isTr ? 'Aktif Efekt' : 'Active FX'}</span>
            <span className="performance-stat__value">{m.activeEffects}</span>
          </div>
          <div className="performance-stat">
            <span className="performance-stat__label">{isTr ? 'Motor' : 'Engine'}</span>
            <span className={`performance-stat__value ${m.contextState === 'running' ? 'is-ok' : ''}`}>
              {engineStateLabel}
            </span>
          </div>
        </div>

        {/* Audio Hardware Info */}
        <div className="performance-audio">
          <div className="performance-audio__item">
            <span>{isTr ? 'Donanım Gecikmesi' : 'Hardware Latency'}</span>
            <strong>{m.audioLatency > 0 ? `${m.audioLatency.toFixed(1)} ms` : '—'}</strong>
          </div>
          <div className="performance-audio__item">
            <span>{isTr ? 'Örnekleme Hızı' : 'Sample Rate'}</span>
            <strong>{(m.sampleRate / 1000).toFixed(1).replace('.0', '')} kHz</strong>
          </div>
          <div className="performance-audio__item">
            <span>{isTr ? 'Oturum Süresi' : 'Session Time'}</span>
            <strong>{formatDuration(m.sessionDuration || 0)}</strong>
          </div>
        </div>

        {/* Warnings */}
        {warnings.length > 0 && (
          <div className="performance-warnings">
            {warnings.map((w, idx) => (
              <div key={idx} className={`performance-warning performance-warning--${w.level}`}>
                <AlertTriangle size={14} className="performance-warning__icon" />
                <div className="performance-warning__content">
                  <div className="performance-warning__message">
                    {isTr ? (w.messageTr || w.message) : (w.messageEn || w.message)}
                  </div>
                  <div className="performance-warning__tip">
                    {isTr ? (w.tipTr || w.tip) : (w.tipEn || w.tip)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="performance-overlay__hint">
        <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>M</kbd> {isTr ? 'ile aç / kapat' : 'to toggle'}
      </div>
    </aside>
  );
}

function getStatus(value, warn, crit) {
  if (value >= crit) return 'critical';
  if (value >= warn) return 'warning';
  return 'good';
}

function formatDuration(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}
