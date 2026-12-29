/**
 * ApiLogOverlay — Floating Studio Diagnostic & Rate-Limit Inspector.
 *
 * - Toggle anytime with Ctrl+Shift+L
 * - Stays completely out of the way until opened (or shows a tiny clickable alert badge
 *   in the header ONLY if a 429 rate-limit, API loop, or 4xx/5xx error happens!)
 * - Shows: live req/min, remaining rate limit, top endpoints with exact caller file:line,
 *   loop alerts, filterable request stream, and 1-click JSON export.
 */

import React, { useEffect, useState, useMemo } from 'react';
import { Activity, AlertTriangle, Copy, Check, Trash2, X, ShieldAlert } from 'lucide-react';
import {
  subscribeApiTelemetry,
  clearApiTelemetry,
  exportTelemetryReport,
} from '@/lib/diagnostics/apiTelemetry';
import './ApiLogOverlay.css';

const AlertContext = React.createContext(null);
export function ApiLogBadge() {
  return React.useContext(AlertContext);
}

export default function ApiLogOverlay({ children }) {
  const [isOpen, setIsOpen] = useState(false);
  const [filter, setFilter] = useState('all'); // 'all' | 'errors' | 'loops'
  const [copied, setCopied] = useState(false);
  const [snap, setSnap] = useState({
    entries: [],
    reqLastMinute: 0,
    errorCount: 0,
    rateLimit: { limit: null, remaining: null, cooldownMs: 0, total429Count: 0 },
    loopAlerts: [],
    topEndpoints: [],
  });

  useEffect(() => subscribeApiTelemetry(setSnap), []);

  // Tick cooldown timer while rate-limited
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!snap.rateLimit.cooldownMs) return undefined;
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [snap.rateLimit.cooldownMs > 0]);

  // Global shortcut: Ctrl+Shift+L toggles the API Diagnostic Inspector
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        setIsOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const filteredEntries = useMemo(() => {
    if (filter === 'errors') {
      return snap.entries.filter(
        (e) =>
          (typeof e.status === 'number' && e.status >= 400) ||
          e.status === 'NET_ERR' ||
          e.status === 'SKIPPED_429'
      );
    }
    if (filter === 'loops') {
      return snap.entries.filter((e) => e.isLoopSuspect || e.status === 429 || e.status === 'SKIPPED_429');
    }
    return snap.entries;
  }, [snap.entries, filter]);

  const cooldownSec = Math.ceil(Math.max(0, (snap.rateLimit.blockedUntil || 0) - Date.now()) / 1000);
  const hasCriticalAlert = snap.loopAlerts.length > 0 || snap.rateLimit.total429Count > 0 || cooldownSec > 0;
  const hasAnyError = snap.errorCount > 0;

  const handleCopyReport = async () => {
    try {
      await navigator.clipboard.writeText(exportTelemetryReport());
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* ignore */ }
  };

  const badge = !isOpen && (hasCriticalAlert || hasAnyError) && (
    <button
      type="button"
      className={`api-log-pill ${hasCriticalAlert ? 'is-critical' : 'is-warn'}`}
      onClick={() => setIsOpen(true)}
      title="API & Rate-Limit Loglayıcıyı Aç (Ctrl+Shift+L)"
    >
      {hasCriticalAlert ? <ShieldAlert size={13} /> : <Activity size={13} />}
      <span>
        API {snap.reqLastMinute}/dk
        {cooldownSec > 0 ? ` • 429 (${cooldownSec}s)` : ''}
        {snap.loopAlerts.length > 0 ? ` • DÖNGÜ!` : ''}
        {!hasCriticalAlert && snap.errorCount > 0 ? ` • ${snap.errorCount} hata` : ''}
      </span>
    </button>
  );

  return <AlertContext.Provider value={badge}>
    {children}
    {isOpen && <div className="api-log-panel" role="dialog" aria-label="DAWG API Diagnostic Logger">
      <div className="api-log-panel__header">
        <div className="api-log-panel__title">
          <Activity size={14} />
          <span>API &amp; Rate-Limit Loglayıcı</span>
          <span className="api-log-panel__kbd">Ctrl+Shift+L</span>
        </div>
        <div className="api-log-panel__header-actions">
          <button type="button" onClick={handleCopyReport} title="JSON Raporu Kopyala">
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? 'Kopyalandı' : 'JSON'}</span>
          </button>
          <button type="button" onClick={clearApiTelemetry} title="Logları Temizle">
            <Trash2 size={13} />
          </button>
          <button type="button" onClick={() => setIsOpen(false)} title="Kapat">
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Live Metrics Bar */}
      <div className="api-log-panel__metrics">
        <div className="api-log-metric">
          <span>Son 60sn</span>
          <strong>{snap.reqLastMinute} istek</strong>
        </div>
        <div className="api-log-metric">
          <span>Kalan Limit</span>
          <strong>
            {snap.rateLimit.remaining !== null
              ? `${snap.rateLimit.remaining}${snap.rateLimit.limit ? ` / ${snap.rateLimit.limit}` : ''}`
              : '—'}
          </strong>
        </div>
        <div className={`api-log-metric ${snap.errorCount > 0 ? 'is-err' : ''}`}>
          <span>Hatalar / 429</span>
          <strong>{snap.errorCount} / {snap.rateLimit.total429Count}</strong>
        </div>
        <div className={`api-log-metric ${cooldownSec > 0 ? 'is-err' : ''}`}>
          <span>Cooldown</span>
          <strong>{cooldownSec > 0 ? `${cooldownSec}s` : 'Normal'}</strong>
        </div>
      </div>

      {/* Loop Alert Banner */}
      {snap.loopAlerts.length > 0 && (
        <div className="api-log-alert">
          <AlertTriangle size={14} />
          <div>
            <strong>İstek Döngüsü Tespit Edildi:</strong>{' '}
            <code>{snap.loopAlerts[0].endpoint}</code> ({snap.loopAlerts[0].count}x / 10sn) —{' '}
            <span>{snap.loopAlerts[0].caller}</span>
          </div>
        </div>
      )}

      {/* Top Endpoints (60s) */}
      {snap.topEndpoints.length > 0 && (
        <div className="api-log-top">
          <div className="api-log-section-title">En Çok Çağrılan Endpointler (Son 60sn)</div>
          <div className="api-log-top__list">
            {snap.topEndpoints.map((item) => (
              <div key={item.endpointKey} className="api-log-top__row">
                <span className="api-log-top__ep">{item.endpointKey}</span>
                <span className="api-log-top__caller">{item.lastCaller}</span>
                <span className={`api-log-top__count ${item.count >= 8 ? 'is-hot' : ''}`}>
                  {item.count}x
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filter Tabs */}
      <div className="api-log-filters">
        {[
          { id: 'all', label: `Tümü (${snap.entries.length})` },
          { id: 'errors', label: `Hatalar (${snap.errorCount})` },
          { id: 'loops', label: `429 & Döngüler` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={filter === tab.id ? 'active' : ''}
            onClick={() => setFilter(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Live Request Stream */}
      <div className="api-log-stream">
        {filteredEntries.length === 0 ? (
          <div className="api-log-empty">Henüz kayıt yok.</div>
        ) : (
          filteredEntries.slice(0, 80).map((entry) => {
            const isErr =
              (typeof entry.status === 'number' && entry.status >= 400) ||
              entry.status === 'NET_ERR';
            const is429 = entry.status === 429 || entry.status === 'SKIPPED_429';
            return (
              <div
                key={entry.id}
                className={`api-log-row ${is429 ? 'is-429' : isErr ? 'is-err' : ''} ${entry.isLoopSuspect ? 'is-loop' : ''}`}
              >
                <span className="api-log-row__time">
                  {new Date(entry.timestamp).toLocaleTimeString('tr-TR', { hour12: false })}
                </span>
                <span className={`api-log-row__status ${is429 ? 'is-429' : isErr ? 'is-err' : 'is-ok'}`}>
                  {entry.status}
                </span>
                <span className="api-log-row__method">{entry.method}</span>
                <span className="api-log-row__ep" title={entry.endpoint}>
                  {entry.endpoint}
                </span>
                <span className="api-log-row__caller" title={entry.caller}>
                  {entry.caller}
                </span>
                <span className="api-log-row__ms">
                  {entry.durationMs !== null ? `${entry.durationMs}ms` : '...'}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>}
  </AlertContext.Provider>;
}
