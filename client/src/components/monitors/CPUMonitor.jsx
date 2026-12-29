import React, { useEffect, useState } from 'react';
import EventBus from '@/lib/core/EventBus';
import { useLocale } from '@/store/useLocaleStore';
import './CPUMonitor.css';

// Show only an actual audio issue, a busy UI frame budget, or the open monitor.
// Browsers without render timing support must never show a made-up DSP load.
export const CPUMonitor = () => {
  const isTr = useLocale().locale === 'tr';
  const [metrics, setMetrics] = useState(null);
  const [overlayOpen, setOverlayOpen] = useState(false);

  useEffect(() => {
    EventBus.on('PERFORMANCE_UPDATE', setMetrics);
    EventBus.on('ui:performance-overlay-state', setOverlayOpen);
    return () => {
      EventBus.off('PERFORMANCE_UPDATE', setMetrics);
      EventBus.off('ui:performance-overlay-state', setOverlayOpen);
    };
  }, []);

  const dsp = metrics?.cpuUsage;
  const frame = metrics?.uiFrame;
  const lost = metrics?.newDropouts;
  const busyUI = frame && frame.p95Ms >= frame.budgetMs;
  if (!overlayOpen && !lost && !busyUI && !(dsp >= 65)) return null;

  let label = isTr ? 'Performans' : 'Performance';
  if (lost) label = isTr ? `Kesinti +${lost}` : `Underrun +${lost}`;
  else if (dsp >= 65 || (!busyUI && Number.isFinite(dsp))) label = `DSP ${Math.round(dsp)}%`;
  else if (frame) label = `UI ${frame.p95Ms.toFixed(1)} ms`;
  const tooltip = `${label} · ${isTr ? 'Performans Monitörü' : 'Performance Monitor'} (Ctrl+Shift+M)`;

  return (
    <button
      type="button"
      className="cpu-monitor"
      data-load={lost || dsp >= 85 ? 'critical' : busyUI || dsp >= 65 ? 'high' : 'normal'}
      onClick={() => EventBus.emit('ui:toggle-performance-overlay')}
      title={tooltip}
      aria-label={tooltip}
      aria-pressed={overlayOpen}
    >
      {label}
    </button>
  );
};

export default CPUMonitor;
