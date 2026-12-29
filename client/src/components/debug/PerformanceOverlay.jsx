import React, { useState, useEffect, useCallback } from 'react';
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

  const readCurrentSnapshot = useCallback(() => {
    const monitor = performanceMonitor || AudioEngineGlobal.get()?.performanceService;
    if (monitor?.getMetrics) {
      setMetrics(monitor.getMetrics());
      if (monitor.getWarnings) {
        setWarnings(monitor.getWarnings());
      }
    }
  }, [performanceMonitor]);

  useEffect(() => {
    const toggle = () => setVisible(previous => !previous);
    EventBus.on('ui:toggle-performance-overlay', toggle);
    return () => EventBus.off('ui:toggle-performance-overlay', toggle);
  }, []);

  useEffect(() => {
    EventBus.emit('ui:performance-overlay-state', visible);
    if (!visible) return;
    readCurrentSnapshot();
    EventBus.on('PERFORMANCE_UPDATE', setMetrics);
    EventBus.on('PERFORMANCE_WARNING', setWarnings);
    return () => {
      EventBus.off('PERFORMANCE_UPDATE', setMetrics);
      EventBus.off('PERFORMANCE_WARNING', setWarnings);
    };
  }, [visible, readCurrentSnapshot]);

  const handleClose = () => setVisible(false);

  const handleResetPeak = () => {
    const monitor = performanceMonitor || AudioEngineGlobal.get()?.performanceService;
    monitor?.resetMetrics?.();
    readCurrentSnapshot();
  };

  if (!visible) {
    return null;
  }

  const m = metrics || {
    cpuUsage: null,
    cpuPeak: null,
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
    sampleRate: null,
    contextState: 'suspended',
    sessionDuration: 0,
  };

  const unavailable = isTr ? 'Desteklenmiyor' : 'Unsupported';
  const dspAvailable = Number.isFinite(m.cpuUsage);
  const render = m.renderTiming;
  const ms = value => Number.isFinite(value) ? `${value.toFixed(1)} ms` : '—';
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
        <div className="performance-metric">
          <div className="performance-metric__row">
            <span className="performance-metric__label">{isTr ? 'Ses işleme (DSP)' : 'Audio render (DSP)'}</span>
            <span className="performance-metric__meta">
              {dspAvailable
                ? `${isTr ? 'Tepe' : 'Peak'} ${m.cpuPeak == null ? '—' : Math.round(m.cpuPeak) + '%'}`
                : (isTr ? 'Ölçüm yok' : 'Unavailable')}
            </span>
          </div>
          {dspAvailable && (
            <div className={`performance-bar performance-bar--${cpuStatus}`}>
              <div className="performance-bar__fill" style={{ width: `${Math.min(100, m.cpuUsage)}%` }} />
              <span className="performance-bar__text">{Math.round(m.cpuUsage)}%</span>
            </div>
          )}
        </div>

        <div className="performance-metric">
          <div className="performance-metric__row">
            <span className="performance-metric__label">{isTr ? 'Bellek (JS Heap)' : 'Memory (JS Heap)'}</span>
            <span className="performance-metric__meta">
              {m.memorySupported ? `${m.memoryUsed} / ${m.memoryTotal} MiB` : unavailable}
            </span>
          </div>
          {m.memorySupported && (
            <div className={`performance-bar performance-bar--${memoryStatus}`}>
              <div className="performance-bar__fill" style={{ width: `${m.memoryPercent}%` }} />
              <span className="performance-bar__text">{m.memoryPercent}%</span>
            </div>
          )}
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
            <span>{isTr ? 'Çıkış kesintileri' : 'Output underruns'}</span>
            <strong>{m.dropouts == null ? unavailable : `${m.dropouts} · ${ms(m.dropoutDurationMs)}`}</strong>
          </div>
          <div className="performance-audio__item">
            <span>{isTr ? 'Geç / atlanan nota' : 'Late / skipped notes'}</span>
            <strong>{m.lateNotes == null ? '—' : `${m.lateNotes} / ${m.missedNotes}`}</strong>
          </div>
          <div className="performance-audio__item">
            <span>{isTr ? 'En geç nota teslimi' : 'Worst note delay'}</span>
            <strong>{ms(m.worstNoteDelayMs)}</strong>
          </div>
          <div className="performance-audio__item">
            <span>{isTr ? 'Arayüz güncellemesi p95' : 'UI update p95'}</span>
            <strong>{ms(m.uiFrame?.p95Ms)}</strong>
          </div>
          <div className="performance-audio__item">
            <span>{isTr ? 'Son çevrimdışı render' : 'Last offline render'}</span>
            <strong>{render ? ms(render.elapsedMs) + (render.speed ? ` · ${render.speed.toFixed(1)}×` : '') : '—'}</strong>
          </div>
          <div className="performance-audio__item">
            <span>{m.averageLatencyMs != null
              ? (isTr ? 'Ort. çıkış gecikmesi' : 'Mean output latency')
              : (isTr ? 'Çıkış gecikmesi' : 'Output latency')}</span>
            <strong>{ms(m.averageLatencyMs ?? (m.audioLatency > 0 ? m.audioLatency : null))}</strong>
          </div>
          <div className="performance-audio__item">
            <span>{isTr ? 'Örnekleme hızı' : 'Sample rate'}</span>
            <strong>{m.sampleRate ? (m.sampleRate / 1000).toFixed(1).replace('.0', '') + ' kHz' : '—'}</strong>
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
