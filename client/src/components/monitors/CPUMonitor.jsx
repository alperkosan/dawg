/**
 * CPU Monitor Component
 *
 * Displays live CPU load from PerformanceService (with RealCPUMonitor fallback).
 * Clicking toggles the live PerformanceOverlay panel.
 */

import React, { useState, useEffect } from 'react';
import { Cpu } from 'lucide-react';
import EventBus from '@/lib/core/EventBus';
import { realCPUMonitor } from '@/lib/utils/RealCPUMonitor';
import { useLocale } from '@/store/useLocaleStore';
import './CPUMonitor.css';

export const CPUMonitor = () => {
  const { locale } = useLocale();
  const isTr = locale === 'tr';

  const [cpuUsage, setCpuUsage] = useState(0);
  const [overlayOpen, setOverlayOpen] = useState(false);

  useEffect(() => {
    let smoothed = 0;
    let lastEventAt = 0;

    const handlePerfUpdate = (metrics) => {
      if (typeof metrics?.cpuUsage !== 'number') return;
      lastEventAt = Date.now();
      smoothed = Math.round(smoothed * 0.4 + metrics.cpuUsage * 0.6);
      setCpuUsage(smoothed);
    };

    const handleOverlayState = (isOpen) => {
      setOverlayOpen(Boolean(isOpen));
    };

    EventBus.on('PERFORMANCE_UPDATE', handlePerfUpdate);
    EventBus.on('ui:performance-overlay-state', handleOverlayState);

    // Fallback poll if PerformanceService hasn't emitted yet
    const fallbackId = setInterval(() => {
      if (Date.now() - lastEventAt < 1800) return;
      const raw = realCPUMonitor.getCPUUsage();
      smoothed = Math.round(smoothed * 0.5 + raw * 0.5);
      setCpuUsage(smoothed);
    }, 1000);

    return () => {
      EventBus.off('PERFORMANCE_UPDATE', handlePerfUpdate);
      EventBus.off('ui:performance-overlay-state', handleOverlayState);
      clearInterval(fallbackId);
    };
  }, []);

  const displayValue = Math.min(100, Math.max(0, Math.round(cpuUsage)));
  const isCritical = displayValue >= 85;
  const isWarning = !isCritical && displayValue >= 60;

  const getColor = () => {
    if (isCritical) return 'var(--zenith-error)';
    if (isWarning) return 'var(--zenith-warning)';
    return 'var(--zenith-success)';
  };

  const statusText = isTr
    ? (isCritical ? 'Kritik yük' : isWarning ? 'Yüksek yük' : 'Normal')
    : (isCritical ? 'Critical load' : isWarning ? 'Moderate load' : 'Normal');

  const tooltip = isTr
    ? `İşlemci: %${displayValue} (${statusText}) — Detaylı performans monitörü için tıkla (Ctrl+Shift+M)`
    : `CPU: ${displayValue}% (${statusText}) — Click for live Performance Monitor (Ctrl+Shift+M)`;

  return (
    <button
      type="button"
      className={`cpu-monitor ${overlayOpen ? 'cpu-monitor--active' : ''}`}
      onClick={() => EventBus.emit('ui:toggle-performance-overlay')}
      title={tooltip}
      aria-label={tooltip}
      aria-pressed={overlayOpen}
    >
      <Cpu
        size={13}
        className="cpu-monitor__icon"
        style={{ color: getColor() }}
      />
      <div className="cpu-monitor__bar-container">
        <div
          className={`cpu-monitor__bar ${isWarning ? 'cpu-monitor__bar--warning' : ''} ${isCritical ? 'cpu-monitor__bar--critical' : ''}`}
          style={{ width: `${displayValue}%` }}
        />
      </div>
      <span
        className="cpu-monitor__value"
        style={{ color: getColor() }}
      >
        {displayValue}%
      </span>
    </button>
  );
};

export default CPUMonitor;
