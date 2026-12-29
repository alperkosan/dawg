import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Sliders,
  Cpu,
  Volume2,
  Zap,
  CheckCircle,
  Info,
  Headphones,
  Play,
  Gauge,
  RefreshCw,
  Copy,
  Activity,
} from 'lucide-react';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { useLocale } from '@/store/useLocaleStore';
import { useToast } from '@/providers/ToastProvider';
import { speakers } from '@/lib/audio/speakers';
import { useAudioOutputStore } from '@/store/useAudioOutputStore';

const PRESETS = [
  {
    id: 'maximum-performance',
    nameTr: 'Düşük Yük',
    nameEn: 'Low Load',
    descTr: 'Efektsiz güvenli mod — eski veya yoğun sistemlerde takılmadan taslak çalışma.',
    descEn: 'FX-bypassed safe mode for maximum stability on low-spec systems.',
    settings: {
      sampleRate: 44100,
      latencyHint: 'playback',
      maxPolyphony: 16,
      ppq: 96,
      lookaheadTime: 0.2,
      scheduleAheadTime: 0.25,
      enableRealTimeEffects: false,
    },
  },
  {
    id: 'balanced',
    nameTr: 'Dengeli',
    nameEn: 'Balanced',
    descTr: 'Günlük beat ve miks için önerilen pro standart (tüm efektler açık).',
    descEn: 'Recommended pro mixing sweet spot with all real-time FX enabled.',
    settings: {
      sampleRate: 44100,
      latencyHint: 'playback',
      maxPolyphony: 24,
      ppq: 96,
      lookaheadTime: 0.16,
      scheduleAheadTime: 0.2,
      enableRealTimeEffects: true,
    },
  },
  {
    id: 'high-quality',
    nameTr: 'Stüdyo',
    nameEn: 'Studio',
    descTr: 'Canlı MIDI çalma ve yüksek çözünürlük için düşük gecikmeli stüdyo modu.',
    descEn: 'Low-latency studio mode for live MIDI input and tighter timing.',
    settings: {
      sampleRate: 48000,
      latencyHint: 'interactive',
      maxPolyphony: 64,
      ppq: 480,
      lookaheadTime: 0.08,
      scheduleAheadTime: 0.12,
      enableRealTimeEffects: true,
    },
  },
  {
    id: 'ultra',
    nameTr: 'Ultra Hassas',
    nameEn: 'Ultra Precision',
    descTr: 'Güçlü işlemciler için maksimum zamanlama hassasiyeti.',
    descEn: 'Maximum MIDI precision and polyphony for fast CPUs.',
    settings: {
      sampleRate: 96000,
      latencyHint: 'interactive',
      maxPolyphony: 96,
      ppq: 960,
      lookaheadTime: 0.05,
      scheduleAheadTime: 0.08,
      enableRealTimeEffects: true,
    },
  },
];

const AudioQualitySettings_v2 = ({ currentEngine = null }) => {
  const { locale, t } = useLocale();
  const isTr = locale === 'tr';
  const { showToast } = useToast();

  const {
    supported: outputSupported,
    status: outputStatus,
    devices: outputDevices,
    defaultLabel: defaultOutputLabel,
    selectedId: selectedOutputId,
    busy: outputBusy,
    error: outputError,
    refresh: refreshOutputDevices,
    unlockAndRefresh: unlockOutputDevices,
    selectDevice: selectOutputDevice,
  } = useAudioOutputStore();

  useEffect(() => {
    void useAudioOutputStore.getState().refresh({ silent: true });
  }, []);

  const outputDefaultLabel = defaultOutputLabel
    ? t('output.defaultWithName', { name: defaultOutputLabel })
    : t('output.default');

  const selectedOutputName = useMemo(() => {
    if (!selectedOutputId) return outputDefaultLabel;
    return outputDevices.find((d) => d.deviceId === selectedOutputId)?.label || outputDefaultLabel;
  }, [selectedOutputId, outputDevices, outputDefaultLabel]);

  const handleOutputDeviceChange = useCallback(async (nextId) => {
    const ok = await selectOutputDevice(nextId);
    if (ok) {
      const name = !nextId
        ? outputDefaultLabel
        : outputDevices.find((d) => d.deviceId === nextId)?.label || outputDefaultLabel;
      showToast(t('output.switched', { name }), 'success', 2800);
    } else {
      showToast(t('output.failed'), 'error', 3600);
    }
  }, [selectOutputDevice, outputDefaultLabel, outputDevices, showToast, t]);

  const audioEngine =
    currentEngine ||
    AudioEngineGlobal.get() ||
    (typeof window !== 'undefined' ? window.audioEngine : null);

  const initialEngineSettings = useMemo(() => {
    const live = audioEngine?.getQualitySettings?.() || {};
    return {
      preset: live.preset || 'balanced',
      sampleRate: live.sampleRate || audioEngine?.audioContext?.sampleRate || 44100,
      latencyHint: live.latencyHint || 'playback',
      maxPolyphony: live.maxPolyphony || 24,
      ppq: live.ppq || 96,
      lookaheadTime: live.lookaheadTime || 0.16,
      scheduleAheadTime: live.scheduleAheadTime || 0.2,
      enableRealTimeEffects: live.enableRealTimeEffects ?? true,
    };
  }, [audioEngine]);

  const [draft, setDraft] = useState(initialEngineSettings);
  const [applied, setApplied] = useState(initialEngineSettings);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [testPlaying, setTestPlaying] = useState(false);
  const [reloadNotice, setReloadNotice] = useState(false);
  const [liveStats, setLiveStats] = useState(() => readHardwareStats(audioEngine));

  useEffect(() => {
    const refresh = () => setLiveStats(readHardwareStats(audioEngine));
    refresh();
    const id = setInterval(refresh, 1500);
    return () => clearInterval(id);
  }, [audioEngine]);

  const hasUnsavedChanges = useMemo(() => {
    const keys = [
      'sampleRate',
      'latencyHint',
      'maxPolyphony',
      'ppq',
      'lookaheadTime',
      'scheduleAheadTime',
      'enableRealTimeEffects',
    ];
    return keys.some((k) => draft[k] !== applied[k]);
  }, [draft, applied]);

  const needsReloadForDraft = Boolean(
    liveStats.sampleRate &&
      (draft.sampleRate !== liveStats.sampleRate ||
        draft.latencyHint !== (audioEngine?.settings?.latencyHint || 'playback'))
  );

  const handleSelectPreset = (preset) => {
    setDraft({
      preset: preset.id,
      ...preset.settings,
    });
  };

  const handleFieldChange = (key, value) => {
    setDraft((prev) => ({
      ...prev,
      preset: 'custom',
      [key]: value,
    }));
  };

  const applySettings = useCallback(() => {
    setIsApplying(true);
    try {
      let requiresReload = false;
      if (audioEngine && typeof audioEngine.applyQualitySettings === 'function') {
        const res = audioEngine.applyQualitySettings(draft);
        if (!res?.success) {
          throw new Error(res?.error || 'Failed to apply settings');
        }
        requiresReload = Boolean(res.requiresReload);
      } else if (typeof window !== 'undefined') {
        window.localStorage.setItem('dawg-audio-quality-v1', JSON.stringify(draft));
      }

      setApplied({ ...draft });
      setReloadNotice(requiresReload);
      setLiveStats(readHardwareStats(audioEngine));

      showToast(
        requiresReload
          ? (isTr
              ? 'Anlık ayarlar uygulandı — sample rate / gecikme modu yenilemede aktif olur.'
              : 'Live settings applied — sample rate / latency mode takes effect after reload.')
          : (isTr ? 'Ses ayarları anında uygulandı.' : 'Audio settings applied live.'),
        'success',
        3600
      );
    } catch (error) {
      showToast(
        isTr ? `Ayarlar uygulanamadı: ${error.message}` : `Failed to apply: ${error.message}`,
        'error',
        4500
      );
    } finally {
      setIsApplying(false);
    }
  }, [audioEngine, draft, isTr, showToast]);

  const playTestTone = useCallback(async () => {
    const ctx = audioEngine?.audioContext;
    if (!ctx) {
      showToast(isTr ? 'Ses motoru henüz hazır değil.' : 'Audio engine not ready.', 'error', 3000);
      return;
    }

    if (ctx.state === 'closed') {
      showToast(isTr ? 'Ses motoru kapalı — sayfayı yenile.' : 'AudioContext is closed — please reload.', 'error', 4000);
      return;
    }

    setTestPlaying(true);
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);

      osc.connect(gain);
      gain.connect(speakers(ctx));
      osc.start(now);
      osc.stop(now + 0.68);

      setTimeout(() => setTestPlaying(false), 700);
    } catch (error) {
      showToast(isTr ? `Test sesi çalınamadı: ${error.message}` : `Test tone failed: ${error.message}`, 'error', 4000);
      setTestPlaying(false);
    }
  }, [audioEngine, isTr, showToast]);

  const copySettings = useCallback(() => {
    const payload = {
      settings: draft,
      outputDevice: selectedOutputName,
      hardware: liveStats,
      timestamp: new Date().toISOString(),
    };
    navigator.clipboard?.writeText(JSON.stringify(payload, null, 2));
    showToast(isTr ? 'Ses ayarları panoya kopyalandı.' : 'Audio settings copied to clipboard.', 'success', 2600);
  }, [draft, selectedOutputName, liveStats, isTr, showToast]);

  const cpuCores = typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency || 4) : 4;
  const deviceRam = typeof navigator !== 'undefined' && navigator.deviceMemory ? `${navigator.deviceMemory} GB` : null;

  return (
    <div className="audio-quality-settings-v2">
      <div className="settings-content">
        {/* Live Hardware Telemetry */}
        <div className="quick-stats">
          <div className="stat-card">
            <Gauge size={16} />
            <div className="stat-content">
              <span className="stat-label">{isTr ? 'Donanım Gecikmesi' : 'Hardware Latency'}</span>
              <span className="stat-value">
                {liveStats.latencyMs > 0 ? `${liveStats.latencyMs.toFixed(1)} ms` : '—'}
              </span>
            </div>
            <div className={`stat-indicator ${liveStats.latencyMs <= 28 ? 'good' : liveStats.latencyMs <= 45 ? 'average' : 'poor'}`} />
          </div>

          <div className="stat-card">
            <Volume2 size={16} />
            <div className="stat-content">
              <span className="stat-label">{isTr ? 'Aktif Sample Rate' : 'Active Sample Rate'}</span>
              <span className="stat-value">
                {(liveStats.sampleRate / 1000).toFixed(1).replace('.0', '')} kHz
              </span>
            </div>
            <div className={`stat-indicator ${liveStats.sampleRate >= 44100 ? 'good' : 'average'}`} />
          </div>

          <div className="stat-card">
            <Zap size={16} />
            <div className="stat-content">
              <span className="stat-label">{isTr ? 'Polifoni Limiti' : 'Polyphony Cap'}</span>
              <span className="stat-value">{applied.maxPolyphony} {isTr ? 'ses' : 'voices'}</span>
            </div>
            <div className="stat-indicator good" />
          </div>

          <div className="stat-card">
            <Activity size={16} />
            <div className="stat-content">
              <span className="stat-label">{isTr ? 'Motor Durumu' : 'Engine State'}</span>
              <span className="stat-value">
                {liveStats.state === 'running'
                  ? (isTr ? 'Aktif' : 'Running')
                  : (isTr ? 'Beklemede' : 'Suspended')}
              </span>
            </div>
            <div className={`stat-indicator ${liveStats.state === 'running' ? 'good' : 'average'}`} />
          </div>
        </div>

        {/* System Hardware Summary (read directly, zero blocking benchmark) */}
        <div className="system-bar">
          <div className="system-bar__item">
            <Cpu size={13} />
            <span>{cpuCores} {isTr ? 'çekirdek' : 'cores'}</span>
          </div>
          {deviceRam && (
            <div className="system-bar__item">
              <span>RAM {deviceRam}</span>
            </div>
          )}
          <div className="system-bar__item">
            <span>AudioWorklet: <strong>{liveStats.workletSupported ? (isTr ? 'Destekli' : 'Ready') : (isTr ? 'Yok' : 'No')}</strong></span>
          </div>
          <div className="system-bar__item">
            <span>{isTr ? 'Aktif PPQ' : 'Active PPQ'}: <strong>{liveStats.ppq}</strong></span>
          </div>
        </div>

        {/* Audio Output Device (Live setSinkId) */}
        <div className="output-device-section-v2">
          <div className="output-device-header">
            <div className="output-device-title">
              <Headphones size={14} />
              <h3>{isTr ? 'Ses Çıkış Cihazı' : 'Audio Output Device'}</h3>
            </div>
            <span className="setting-badge live">{isTr ? 'Anlık' : 'Live'}</span>
          </div>

          <div className="output-device-controls">
            <select
              aria-label={t('output.label')}
              className="setting-select output-device-select"
              value={selectedOutputId}
              disabled={!outputSupported || outputBusy || outputStatus !== 'ready'}
              onChange={(e) => void handleOutputDeviceChange(e.target.value)}
            >
              <option value="">{outputDefaultLabel}</option>
              {outputDevices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>{d.label}</option>
              ))}
            </select>

            {outputSupported && (
              <button
                type="button"
                className="output-device-btn"
                disabled={outputBusy}
                onClick={() => void (outputStatus === 'ready' ? refreshOutputDevices() : unlockOutputDevices())}
              >
                <RefreshCw size={13} className={outputBusy ? 'spinning' : ''} />
                <span>
                  {outputStatus === 'ready'
                    ? t('output.refresh')
                    : t('output.listDevices')}
                </span>
              </button>
            )}
          </div>

          {outputStatus === 'ready' && (
            <small className="output-device-hint">
              {isTr
                ? 'Değişiklik sayfa yenilenmeden miks, önizleme, metronom ve test sesine anında uygulanır.'
                : 'Applies immediately to the studio mix, previews, metronome, and test tone without reloading.'}
            </small>
          )}

          {(outputStatus === 'idle' || outputStatus === 'needs-permission') && (
            <small className="output-device-hint">
              {isTr
                ? 'Hoparlör ve kulaklık isimlerini görmek için “Cihazları listele” düğmesine bas; tarayıcı tek seferlik ses cihazı izni ister.'
                : 'Click “List devices” to reveal speaker and headphone names; your browser requests one-time audio device access.'}
            </small>
          )}

          {(outputStatus === 'blocked' || outputStatus === 'no-mic' || outputStatus === 'unsupported' || outputError) && (
            <div className="validation-message warning">
              <Info size={15} />
              <span>
                {outputStatus === 'blocked'
                  ? t('output.blocked')
                  : outputStatus === 'no-mic'
                    ? t('output.noMic')
                    : outputStatus === 'unsupported'
                      ? t('output.unsupported')
                      : outputError}
              </span>
            </div>
          )}
        </div>

        {/* Reload notice when sampleRate / latencyHint differs from live AudioContext */}
        {(reloadNotice || needsReloadForDraft) && (
          <div className="validation-message warning">
            <Info size={15} />
            <span>
              {isTr
                ? 'Tarayıcı kuralı gereği sample rate ve gecikme modu ancak sayfa yenilendiğinde değişir; polifoni, PPQ, lookahead ve efekt ayarı anında uygulanır.'
                : 'Browser Web Audio locks sample rate and latency mode per session — changes apply after reload, while polyphony, PPQ, lookahead, and FX apply immediately.'}
            </span>
          </div>
        )}

        {/* Quality Presets */}
        <div className="preset-section-v2">
          <div className="section-header">
            <h3>{isTr ? 'Hazır Profiller' : 'Quality Profiles'}</h3>
            <span className="preset-hint">
              {isTr ? 'Bir profil seç ya da alttan ince ayar yap' : 'Pick a profile or fine-tune below'}
            </span>
          </div>

          <div className="preset-grid-v2">
            {PRESETS.map((preset) => {
              const isSelected = draft.preset === preset.id;
              const isApplied = applied.preset === preset.id && !hasUnsavedChanges;

              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`preset-card-v2 ${isSelected ? 'selected' : ''} ${isApplied ? 'applied' : ''}`}
                  onClick={() => handleSelectPreset(preset)}
                >
                  <div className="preset-header-v2">
                    <h4>{isTr ? preset.nameTr : preset.nameEn}</h4>
                    {isApplied && <CheckCircle size={14} className="applied-icon" />}
                    {isSelected && !isApplied && <div className="selected-dot" />}
                  </div>
                  <p className="preset-description-v2">{isTr ? preset.descTr : preset.descEn}</p>
                  <div className="preset-specs-v2">
                    <span>{preset.settings.sampleRate / 1000} kHz</span>
                    <span>·</span>
                    <span>{preset.settings.ppq} PPQ</span>
                    <span>·</span>
                    <span>{preset.settings.maxPolyphony} {isTr ? 'ses' : 'voices'}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Advanced Settings Toggle */}
        <div className="advanced-toggle-section">
          <button
            type="button"
            className={`advanced-toggle-btn ${showAdvanced ? 'active' : ''}`}
            onClick={() => setShowAdvanced((v) => !v)}
          >
            <Sliders size={14} />
            <span>
              {showAdvanced
                ? (isTr ? 'Gelişmiş Ayarları Gizle' : 'Hide Advanced Settings')
                : (isTr ? 'Gelişmiş Ayarları Aç' : 'Show Advanced Settings')}
            </span>
          </button>
        </div>

        {/* Advanced Settings — ONLY real engine-wired parameters */}
        {showAdvanced && (
          <div className="advanced-settings-v2">
            <div className="settings-grid">
              {/* Max Polyphony (Live) */}
              <div className="setting-group-v2">
                <label>
                  <Zap size={14} />
                  <span>{isTr ? 'Maksimum Polifoni' : 'Max Polyphony'}</span>
                  <span className="setting-badge live">{isTr ? 'Anlık' : 'Live'}</span>
                </label>
                <div className="slider-container">
                  <input
                    type="range"
                    min={8}
                    max={128}
                    step={8}
                    value={draft.maxPolyphony}
                    onChange={(e) => handleFieldChange('maxPolyphony', parseInt(e.target.value, 10))}
                    className="setting-slider"
                  />
                  <span className="slider-value">{draft.maxPolyphony} {isTr ? 'ses' : 'voices'}</span>
                </div>
                <small>{isTr ? 'Aynı anda çalabilecek üst nota sınırı.' : 'Maximum simultaneous voices.'}</small>
              </div>

              {/* PPQ (Live) */}
              <div className="setting-group-v2">
                <label>
                  <Gauge size={14} />
                  <span>{isTr ? 'MIDI Çözünürlüğü (PPQ)' : 'MIDI Resolution (PPQ)'}</span>
                  <span className="setting-badge live">{isTr ? 'Anlık' : 'Live'}</span>
                </label>
                <select
                  value={draft.ppq}
                  onChange={(e) => handleFieldChange('ppq', parseInt(e.target.value, 10))}
                  className="setting-select"
                >
                  <option value={96}>96 PPQ ({isTr ? 'Standart · Hafif' : 'Standard · Light'})</option>
                  <option value={192}>192 PPQ ({isTr ? 'Dengeli' : 'Balanced'})</option>
                  <option value={480}>480 PPQ ({isTr ? 'Stüdyo' : 'Studio'})</option>
                  <option value={960}>960 PPQ ({isTr ? 'Ultra Hassas' : 'Ultra Precision'})</option>
                </select>
                <small>{isTr ? 'Yüksek PPQ daha ince zamanlama sağlar.' : 'Higher PPQ increases micro-timing precision.'}</small>
              </div>

              {/* Lookahead (Live) */}
              <div className="setting-group-v2">
                <label>
                  <Headphones size={14} />
                  <span>{isTr ? 'Lookahead Penceresi' : 'Lookahead Window'}</span>
                  <span className="setting-badge live">{isTr ? 'Anlık' : 'Live'}</span>
                </label>
                <select
                  value={draft.lookaheadTime}
                  onChange={(e) => handleFieldChange('lookaheadTime', parseFloat(e.target.value))}
                  className="setting-select"
                >
                  <option value={0.05}>50 ms ({isTr ? 'Çok Düşük Gecikme' : 'Ultra Low Latency'})</option>
                  <option value={0.08}>80 ms ({isTr ? 'Düşük Gecikme' : 'Low Latency'})</option>
                  <option value={0.1}>100 ms ({isTr ? 'Dengeli' : 'Balanced'})</option>
                  <option value={0.12}>120 ms ({isTr ? 'Stabil' : 'Stable'})</option>
                  <option value={0.15}>150 ms ({isTr ? 'Çok Stabil' : 'Very Stable'})</option>
                  <option value={0.2}>200 ms ({isTr ? 'Maksimum Kararlılık' : 'Max Stability'})</option>
                </select>
                <small>{isTr ? 'Zamanlayıcının ses olaylarını önden okuma süresi.' : 'Audio scheduler lookahead interval.'}</small>
              </div>

              {/* Schedule Ahead (Live) */}
              <div className="setting-group-v2">
                <label>
                  <Zap size={14} />
                  <span>{isTr ? 'Zamanlama Payı (Schedule Ahead)' : 'Schedule Ahead Time'}</span>
                  <span className="setting-badge live">{isTr ? 'Anlık' : 'Live'}</span>
                </label>
                <select
                  value={draft.scheduleAheadTime}
                  onChange={(e) => handleFieldChange('scheduleAheadTime', parseFloat(e.target.value))}
                  className="setting-select"
                >
                  <option value={0.08}>80 ms ({isTr ? 'Sıkı' : 'Tight'})</option>
                  <option value={0.12}>120 ms ({isTr ? 'Dengeli' : 'Balanced'})</option>
                  <option value={0.15}>150 ms ({isTr ? 'Stabil' : 'Stable'})</option>
                  <option value={0.2}>200 ms ({isTr ? 'Güvenli' : 'Safe'})</option>
                  <option value={0.25}>250 ms ({isTr ? 'Maksimum Kararlılık' : 'Max Stability'})</option>
                </select>
                <small>{isTr ? 'Çıtırtı olursa bu değeri artır.' : 'Increase if you hear audio crackles.'}</small>
              </div>

              {/* Sample Rate (Reload) */}
              <div className="setting-group-v2">
                <label>
                  <Volume2 size={14} />
                  <span>Sample Rate</span>
                  <span className="setting-badge reload">{isTr ? 'Yenileme' : 'Reload'}</span>
                </label>
                <select
                  value={draft.sampleRate}
                  onChange={(e) => handleFieldChange('sampleRate', parseInt(e.target.value, 10))}
                  className="setting-select"
                >
                  <option value={44100}>44.1 kHz (CD)</option>
                  <option value={48000}>48 kHz ({isTr ? 'Stüdyo Standart' : 'Studio Standard'})</option>
                  <option value={96000}>96 kHz ({isTr ? 'Yüksek Çözünürlük' : 'Hi-Res'})</option>
                </select>
                <small>{isTr ? 'Yeni oturumda AudioContext açılırken uygulanır.' : 'Applied when AudioContext initializes on reload.'}</small>
              </div>

              {/* Latency Hint (Reload) */}
              <div className="setting-group-v2">
                <label>
                  <Gauge size={14} />
                  <span>{isTr ? 'Gecikme Modu' : 'Latency Mode'}</span>
                  <span className="setting-badge reload">{isTr ? 'Yenileme' : 'Reload'}</span>
                </label>
                <select
                  value={draft.latencyHint}
                  onChange={(e) => handleFieldChange('latencyHint', e.target.value)}
                  className="setting-select"
                >
                  <option value="interactive">{isTr ? 'Etkileşimli (En düşük gecikme)' : 'Interactive (Lowest latency)'}</option>
                  <option value="balanced">{isTr ? 'Dengeli' : 'Balanced'}</option>
                  <option value="playback">{isTr ? 'Oynatma (En stabil buffer)' : 'Playback (Most stable buffer)'}</option>
                </select>
                <small>{isTr ? 'İşletim sistemi ses tamponu tercihi.' : 'OS audio buffer hint on next session.'}</small>
              </div>
            </div>

            {/* Real-Time Effects Master Toggle (Live) */}
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={draft.enableRealTimeEffects}
                onChange={(e) => handleFieldChange('enableRealTimeEffects', e.target.checked)}
              />
              <div className="checkbox-copy">
                <span>{isTr ? 'Gerçek Zamanlı Kanal Efektleri (Insert FX)' : 'Real-Time Insert Effects'}</span>
                <small>
                  {isTr
                    ? 'Kapatıldığında tüm aktif mikser efektleri anında bypass edilerek CPU rahatlatılır.'
                    : 'When disabled, immediately bypasses active mixer insert FX to save CPU.'}
                </small>
              </div>
            </label>
          </div>
        )}

        {/* Action Buttons */}
        <div className="action-buttons-v2">
          <button
            type="button"
            className="btn-secondary-v2"
            onClick={playTestTone}
            disabled={testPlaying}
          >
            <Play size={14} />
            <span>{testPlaying ? (isTr ? 'Çalıyor…' : 'Playing…') : (isTr ? 'Sesi Test Et' : 'Test Audio')}</span>
          </button>

          <button
            type="button"
            className="btn-secondary-v2"
            onClick={copySettings}
          >
            <Copy size={14} />
            <span>{isTr ? 'Ayarları Kopyala' : 'Copy Config'}</span>
          </button>

          <button
            type="button"
            className="btn-primary-v2"
            onClick={applySettings}
            disabled={isApplying}
          >
            {isApplying ? <RefreshCw size={14} className="spinning" /> : <CheckCircle size={14} />}
            <span>
              {isApplying
                ? (isTr ? 'Uygulanıyor…' : 'Applying…')
                : hasUnsavedChanges
                  ? (isTr ? 'Değişiklikleri Uygula' : 'Apply Changes')
                  : (isTr ? 'Uygula' : 'Apply')}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

function readHardwareStats(audioEngine) {
  const ctx = audioEngine?.audioContext;
  const base = ctx?.baseLatency || 0;
  const out = ctx?.outputLatency || 0;
  return {
    sampleRate: ctx?.sampleRate || audioEngine?.settings?.sampleRate || 48000,
    latencyMs: (base + out) * 1000,
    state: ctx?.state || 'suspended',
    workletSupported: Boolean(ctx && 'audioWorklet' in ctx),
    ppq: audioEngine?.transport?.ppq || audioEngine?.settings?.ppq || 96,
  };
}

export default AudioQualitySettings_v2;
