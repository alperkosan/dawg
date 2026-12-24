/**
 * Drum Sampler Editor
 * Studio-grade single-shot sample instrument editor:
 * - Responsive fluid layout (zero clipping in both centered dialog & docked drawer modes)
 * - Direct interactive graphical input: WaveformWorkbench, ADSRCanvas, LFOCanvas, FilterCurveCanvas
 * - Verified pro audio ranges: logarithmic Cutoff & LFO Speed, power-curve ms Envelopes, bipolar center-detent Pitch/Pan/Env/LFO Amount
 * - Theme-native Zenith colors & TR/EN localization
 */

import { fetchSound } from '@/lib/audio/fetchSound';
import { useEffect, useCallback, useState, useMemo } from 'react';
import { Play, Square } from 'lucide-react';
import { getPreviewManager } from '@/lib/audio/preview';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import useInstrumentEditorStore from '../../../../store/useInstrumentEditorStore';
import { useLocale } from '@/store/useLocaleStore';
import { INSTRUMENT_CATEGORY_ICONS } from '@/config/brandAssets';
import { Slider } from '@/components/controls/base/Slider';
import { WaveformWorkbench } from '@/features/sample_editor_v3/components/WaveformWorkbench';
import '@/features/sample_editor_v3/SampleEditorV3.css';
import './DrumSamplerEditor.css';
import { ADSRCanvas } from '../../../../components/controls/canvas/ADSRCanvas';
import { FilterCurveCanvas } from '../../../../components/controls/canvas/FilterCurveCanvas';
import { LFOCanvas } from '../../../../components/controls/canvas/LFOCanvas';
import { processAudioBuffer } from '@/lib/audio/utils/processAudioBuffer';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const ENVELOPE_PRESETS = [
  { id: 'short-pluck', name: 'Short Pluck', attack: 5, decay: 160, sustain: 20, release: 60 },
  { id: 'medium-hit', name: 'Medium Hit', attack: 10, decay: 400, sustain: 40, release: 120 },
  { id: 'long-tail', name: 'Long Tail', attack: 40, decay: 800, sustain: 70, release: 600 },
  { id: '808-stab', name: '808 Sustain', attack: 0, decay: 0, sustain: 100, release: 40 },
];

const LFO_SHAPES = [
  { id: 'sine', label: 'Sine' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'square', label: 'Square' },
];

const FILTER_TYPES = [
  { id: 'lowpass', label: 'Lowpass' },
  { id: 'highpass', label: 'Highpass' },
  { id: 'bandpass', label: 'Bandpass' },
  { id: 'notch', label: 'Notch' },
];

const formatMs = (v) => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`);
const formatHz = (v) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)} kHz` : `${Math.round(v)} Hz`);

const DrumSamplerEditor = ({ instrumentData }) => {
  const { locale } = useLocale();
  const isTr = locale === 'tr';

  const sampleUrl = instrumentData.url || '';
  const sampleName = instrumentData.name || (sampleUrl.startsWith('data:') ? 'AI Sample' : sampleUrl.split('/').pop() || 'Untitled');
  const displayUrl = sampleUrl.startsWith('data:') ? 'AI Generated Audio' : sampleUrl;

  const [audioBuffer, setAudioBuffer] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);

  // Load audio buffer for waveform
  useEffect(() => {
    const isValidBuffer = (buf) =>
      buf && (buf instanceof AudioBuffer || typeof buf.get === 'function' || (buf.length && buf.numberOfChannels));

    if (isValidBuffer(instrumentData.audioBuffer)) {
      setAudioBuffer(instrumentData.audioBuffer);
      return;
    }

    if (!sampleUrl) return;

    let cancelled = false;
    const loadAudio = async () => {
      try {
        const audioEngine = AudioEngineGlobal.get();
        if (!audioEngine?.audioContext) return;
        const response = await fetchSound(sampleUrl);
        const arrayBuffer = await response.arrayBuffer();
        const buffer = await audioEngine.audioContext.decodeAudioData(arrayBuffer);
        if (!cancelled) setAudioBuffer(buffer);
      } catch (error) {
        console.error('Failed to load audio for waveform:', error);
      }
    };

    loadAudio();
    return () => {
      cancelled = true;
    };
  }, [sampleUrl, instrumentData.audioBuffer]);

  // Setup PreviewManager with current instrument
  useEffect(() => {
    const audioEngine = AudioEngineGlobal.get();
    if (audioEngine?.audioContext && instrumentData) {
      const previewManager = getPreviewManager(audioEngine.audioContext, audioEngine);
      previewManager.setInstrument(instrumentData);
    }
  }, [instrumentData]);

  // Sync destructive buffer edits (Reverse/Normalize/Invert) to audio engine
  useEffect(() => {
    const audioEngine = AudioEngineGlobal.get();
    const isValidBuffer = (buf) =>
      buf && (buf instanceof AudioBuffer || typeof buf.get === 'function' || (buf.length && buf.numberOfChannels));

    if (!audioEngine || !instrumentData.id || !isValidBuffer(audioBuffer)) return;

    const instrument = audioEngine.instruments.get(instrumentData.id);
    if (!instrument || typeof instrument.setBuffer !== 'function') return;

    const precomputed = instrumentData.precomputed || {};
    const processed = processAudioBuffer(audioBuffer, precomputed);
    const finalBuf = processed && isValidBuffer(processed) ? processed : isValidBuffer(audioBuffer) ? audioBuffer : null;

    if (finalBuf) {
      instrument.setBuffer(finalBuf);
      const previewManager = getPreviewManager();
      if (previewManager?.previewInstrument && typeof previewManager.previewInstrument.setBuffer === 'function') {
        previewManager.previewInstrument.setBuffer(finalBuf);
      }
    }
  }, [audioBuffer, instrumentData.precomputed, instrumentData.id]);

  // Play / stop sample preview
  const handlePreview = useCallback(() => {
    const previewManager = getPreviewManager();
    if (!previewManager) return;

    if (isPlaying) {
      previewManager.stopPreview?.();
      setIsPlaying(false);
      return;
    }

    setIsPlaying(true);
    const rawBuf = audioBuffer?.get ? audioBuffer.get() : audioBuffer;
    const duration = Math.min(Math.max(rawBuf?.duration || 1.2, 0.3), 4.0);
    previewManager.previewNote(60, 100, duration);
    setTimeout(() => setIsPlaying(false), duration * 1000);
  }, [audioBuffer, isPlaying]);

  // Real-time parameter update (store + live audio engine + preview engine)
  const handleParameterChange = useCallback(
    (paramName, value) => {
      useInstrumentEditorStore.getState().updateParameter(paramName, value);
      const payload = { [paramName]: value };

      const audioEngine = AudioEngineGlobal.get();
      if (audioEngine && instrumentData.id) {
        const instrument = audioEngine.instruments.get(instrumentData.id);
        if (instrument && typeof instrument.updateParameters === 'function') {
          instrument.updateParameters(payload);
        }
      }

      const previewManager = getPreviewManager();
      if (previewManager?.previewInstrument && typeof previewManager.previewInstrument.updateParameters === 'function') {
        try {
          previewManager.previewInstrument.updateParameters(payload);
        } catch { /* ignore */ }
      }
    },
    [instrumentData.id]
  );

  // Convert instrument data (ms / 0-100) -> ADSRCanvas (s / 0-1)
  const adsrValues = useMemo(
    () => ({
      attack: (instrumentData.attack ?? 0) / 1000,
      decay: (instrumentData.decay ?? 0) / 1000,
      sustain: (instrumentData.sustain ?? 100) / 100,
      release: (instrumentData.release ?? 50) / 1000,
    }),
    [instrumentData.attack, instrumentData.decay, instrumentData.sustain, instrumentData.release]
  );

  const envelopeEnabled = instrumentData.envelopeEnabled ?? false;
  const envelopeTempoSync = instrumentData.envelopeTempoSync ?? false;
  const volumeLfo = instrumentData.volumeLfo || {
    shape: 'sine',
    delay: 0,
    attack: 0,
    amount: 50,
    speed: 2,
    global: false,
    tempoSync: false,
  };

  const handleADSRChange = useCallback(
    (newValues) => {
      if (!envelopeEnabled) handleParameterChange('envelopeEnabled', true);
      if (newValues.attack !== undefined) handleParameterChange('attack', Math.round(newValues.attack * 1000));
      if (newValues.decay !== undefined) handleParameterChange('decay', Math.round(newValues.decay * 1000));
      if (newValues.sustain !== undefined) handleParameterChange('sustain', Math.round(newValues.sustain * 100));
      if (newValues.release !== undefined) handleParameterChange('release', Math.round(newValues.release * 1000));
    },
    [handleParameterChange, envelopeEnabled]
  );

  const handleEnvelopePreset = (presetId) => {
    const preset = ENVELOPE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    if (!envelopeEnabled) handleParameterChange('envelopeEnabled', true);
    handleParameterChange('attack', preset.attack);
    handleParameterChange('decay', preset.decay);
    handleParameterChange('sustain', preset.sustain);
    handleParameterChange('release', preset.release);
  };

  const handleLfoChange = (key, value) => {
    handleParameterChange('volumeLfo', { ...volumeLfo, [key]: value });
  };

  const handleLfoGraphChange = ({ speed, amount }) => {
    const next = { ...volumeLfo };
    if (speed !== undefined) next.speed = speed;
    if (amount !== undefined) next.amount = amount;
    handleParameterChange('volumeLfo', next);
  };

  const handleFilterGraphChange = ({ cutoff, resonance }) => {
    if (cutoff !== undefined) handleParameterChange('filterCutoff', cutoff);
    if (resonance !== undefined) handleParameterChange('filterResonance', resonance);
  };

  const handleInstrumentRegionUpdate = useCallback(
    (updates) => {
      if (!updates) return;
      Object.entries(updates).forEach(([param, value]) => {
        handleParameterChange(param, value);
      });
    },
    [handleParameterChange]
  );

  const rawBuf = audioBuffer?.get ? audioBuffer.get() : audioBuffer;
  const durationLabel = rawBuf?.duration ? `${rawBuf.duration.toFixed(2)}s` : null;
  const sampleRateLabel = rawBuf?.sampleRate ? `${(rawBuf.sampleRate / 1000).toFixed(1)} kHz` : null;

  const volumeDb =
    instrumentData.gain !== undefined
      ? clamp(20 * Math.log10(Math.max(0.0001, instrumentData.gain)), -36, 12)
      : 0;

  const activeFilterType = instrumentData.filterType || 'lowpass';
  const filterCutoff = instrumentData.filterCutoff ?? 20000;
  const filterResonance = clamp(instrumentData.filterResonance ?? 0, 0, 20);
  const filterEnvAmount = instrumentData.filterEnvAmount ?? 0;

  return (
    <div className="drumsampler-editor">
      {/* Compact Sample Header + Hero Waveform Workbench */}
      <div className="drumsampler-editor__section">
        <div className="drumsampler-editor__sample-card">
          <img
            src={INSTRUMENT_CATEGORY_ICONS.sampler}
            alt={sampleName}
            width={40}
            height={40}
            className="drumsampler-editor__sample-badge"
          />
          <div className="drumsampler-editor__sample-info">
            <div className="drumsampler-editor__sample-name">{sampleName}</div>
            <div className="drumsampler-editor__sample-path">
              {displayUrl}
              {durationLabel && ` • ${durationLabel}`}
              {sampleRateLabel && ` • ${sampleRateLabel}`}
            </div>
          </div>
          <button
            type="button"
            className={`drumsampler-editor__preview-btn ${isPlaying ? 'active' : ''}`}
            onClick={handlePreview}
          >
            {isPlaying ? <Square size={13} /> : <Play size={13} />}
            <span>{isPlaying ? (isTr ? 'Durdur' : 'Stop') : (isTr ? 'Ön Dinle' : 'Preview')}</span>
          </button>
        </div>

        <WaveformWorkbench
          instrument={instrumentData}
          buffer={audioBuffer}
          onInstrumentChange={handleInstrumentRegionUpdate}
          isPlaying={isPlaying}
          onPreviewToggle={handlePreview}
        />
      </div>

      {/* Playback & Tone */}
      <div className="drumsampler-editor__section">
        <div className="drumsampler-editor__section-title">
          {isTr ? 'Çalma & Ton' : 'Playback & Tone'}
        </div>
        <div className="drumsampler-editor__controls">
          <Slider
            label={isTr ? 'Perde (Pitch)' : 'Pitch'}
            value={instrumentData.pitch ?? 0}
            min={-24}
            max={24}
            step={0.1}
            defaultValue={0}
            bipolar
            centerDetent
            formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} st`}
            onChange={(value) => handleParameterChange('pitch', value)}
          />
          <Slider
            label={isTr ? 'Ses Seviyesi' : 'Volume'}
            value={volumeDb}
            min={-36}
            max={12}
            step={0.1}
            defaultValue={0}
            bipolar
            centerDetent
            formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
            onChange={(value) => handleParameterChange('gain', Math.pow(10, value / 20))}
          />
          <Slider
            label="Pan"
            value={instrumentData.pan ?? 0}
            min={-1}
            max={1}
            step={0.01}
            defaultValue={0}
            bipolar
            centerDetent
            formatValue={(v) => {
              if (Math.abs(v) < 0.01) return isTr ? 'Orta' : 'Center';
              if (v < 0) return `${Math.round(Math.abs(v) * 100)}% L`;
              return `${Math.round(v * 100)}% R`;
            }}
            onChange={(value) => handleParameterChange('pan', value)}
          />
          <Slider
            label={isTr ? 'Bas Güçlendirme' : 'Bass Boost'}
            value={instrumentData.bassBoost ?? 0}
            min={0}
            max={100}
            step={1}
            defaultValue={0}
            formatValue={(v) => `${Math.round(v)}%`}
            onChange={(value) => handleParameterChange('bassBoost', value)}
          />
        </div>
      </div>

      {/* Interactive Filter + Envelope Grid (2-col on wide dialogs, 1-col on narrow drawers) */}
      <div className="drumsampler-editor__dual-grid">
        {/* Envelope (ADSR) */}
        <div className="drumsampler-editor__section">
          <div className="drumsampler-editor__section-header">
            <span className="drumsampler-editor__section-title">
              {isTr ? 'Zarf (ADSR)' : 'Envelope (ADSR)'}
            </span>
            <div className="drumsampler-editor__envelope-toolbar">
              <button
                type="button"
                className={`drumsampler-editor__toggle ${envelopeEnabled ? 'drumsampler-editor__toggle--active' : ''}`}
                onClick={() => handleParameterChange('envelopeEnabled', !envelopeEnabled)}
              >
                {envelopeEnabled ? (isTr ? 'Açık' : 'On') : (isTr ? 'Kapalı' : 'Off')}
              </button>
              <button
                type="button"
                className={`drumsampler-editor__toggle ${envelopeTempoSync ? 'drumsampler-editor__toggle--active' : ''}`}
                onClick={() => handleParameterChange('envelopeTempoSync', !envelopeTempoSync)}
              >
                {isTr ? 'Tempo' : 'Sync'}
              </button>
              <select
                className="drumsampler-editor__preset-select"
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) {
                    handleEnvelopePreset(e.target.value);
                    e.target.value = '';
                  }
                }}
              >
                <option value="" disabled>{isTr ? 'Hazır Zarf…' : 'Preset…'}</option>
                {ENVELOPE_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ marginBottom: 12 }}>
            <ADSRCanvas {...adsrValues} onChange={handleADSRChange} height={124} />
          </div>

          <div className="drumsampler-editor__controls">
            <Slider
              label="Attack"
              value={instrumentData.attack ?? 0}
              min={0}
              max={1000}
              step={1}
              curve={2.2}
              defaultValue={0}
              formatValue={formatMs}
              onChange={(value) => {
                if (!envelopeEnabled) handleParameterChange('envelopeEnabled', true);
                handleParameterChange('attack', value);
              }}
            />
            <Slider
              label="Decay"
              value={instrumentData.decay ?? 0}
              min={0}
              max={2000}
              step={1}
              curve={2.2}
              defaultValue={150}
              formatValue={formatMs}
              onChange={(value) => {
                if (!envelopeEnabled) handleParameterChange('envelopeEnabled', true);
                handleParameterChange('decay', value);
              }}
            />
            <Slider
              label="Sustain"
              value={instrumentData.sustain ?? 100}
              min={0}
              max={100}
              step={1}
              defaultValue={100}
              formatValue={(v) => `${Math.round(v)}%`}
              onChange={(value) => {
                if (!envelopeEnabled) handleParameterChange('envelopeEnabled', true);
                handleParameterChange('sustain', value);
              }}
            />
            <Slider
              label="Release"
              value={instrumentData.release ?? 50}
              min={0}
              max={2000}
              step={1}
              curve={2.2}
              defaultValue={50}
              formatValue={formatMs}
              onChange={(value) => {
                if (!envelopeEnabled) handleParameterChange('envelopeEnabled', true);
                handleParameterChange('release', value);
              }}
            />
          </div>
        </div>

        {/* Interactive Filter */}
        <div className="drumsampler-editor__section">
          <div className="drumsampler-editor__section-header">
            <span className="drumsampler-editor__section-title">
              {isTr ? 'Filtre (X/Y Grafik)' : 'Filter (Interactive X/Y)'}
            </span>
          </div>

          <FilterCurveCanvas
            filterType={activeFilterType}
            cutoff={filterCutoff}
            resonance={filterResonance}
            envAmount={filterEnvAmount}
            height={124}
            onChange={handleFilterGraphChange}
          />

          <div className="drumsampler-editor__filter-pills">
            {FILTER_TYPES.map((ft) => (
              <button
                key={ft.id}
                type="button"
                className={`drumsampler-editor__shape-btn ${activeFilterType === ft.id ? 'active' : ''}`}
                onClick={() => handleParameterChange('filterType', ft.id)}
              >
                {ft.label}
              </button>
            ))}
          </div>

          <div className="drumsampler-editor__controls">
            <Slider
              label={isTr ? 'Kesim (Cutoff)' : 'Cutoff'}
              value={filterCutoff}
              min={20}
              max={20000}
              step={1}
              logarithmic
              defaultValue={20000}
              formatValue={formatHz}
              onChange={(value) => handleParameterChange('filterCutoff', value)}
            />
            <Slider
              label={isTr ? 'Rezonans (Q)' : 'Resonance'}
              value={filterResonance}
              min={0}
              max={20}
              step={0.1}
              curve={1.6}
              defaultValue={0}
              formatValue={(v) => `${v.toFixed(1)} Q`}
              onChange={(value) => handleParameterChange('filterResonance', value)}
            />
            <Slider
              label={isTr ? 'Filtre Zarfı' : 'Filter Env'}
              value={filterEnvAmount}
              min={-12000}
              max={12000}
              step={10}
              defaultValue={0}
              bipolar
              centerDetent
              formatValue={(v) => {
                if (Math.abs(v) < 10) return '0 Hz';
                const abs = Math.abs(v);
                const sign = v > 0 ? '+' : '-';
                return abs >= 1000 ? `${sign}${(abs / 1000).toFixed(1)} kHz` : `${sign}${Math.round(abs)} Hz`;
              }}
              onChange={(value) => handleParameterChange('filterEnvAmount', value)}
            />
          </div>
        </div>
      </div>

      {/* Interactive Volume LFO */}
      <div className="drumsampler-editor__section">
        <div className="drumsampler-editor__lfo-header">
          <span className="drumsampler-editor__section-title" style={{ marginBottom: 0 }}>
            {isTr ? 'Ses LFO (X/Y Grafik)' : 'Volume LFO (Interactive X/Y)'}
          </span>
          <div className="drumsampler-editor__lfo-actions">
            <button
              type="button"
              className={`drumsampler-editor__toggle ${volumeLfo.tempoSync ? 'drumsampler-editor__toggle--active' : ''}`}
              onClick={() => handleLfoChange('tempoSync', !volumeLfo.tempoSync)}
            >
              Tempo
            </button>
            <button
              type="button"
              className={`drumsampler-editor__toggle ${volumeLfo.global ? 'drumsampler-editor__toggle--active' : ''}`}
              onClick={() => handleLfoChange('global', !volumeLfo.global)}
            >
              Global
            </button>
          </div>
        </div>

        <LFOCanvas
          shape={volumeLfo.shape || 'sine'}
          delay={volumeLfo.delay ?? 0}
          attack={volumeLfo.attack ?? 0}
          amount={volumeLfo.amount ?? 50}
          speed={volumeLfo.speed ?? 2}
          height={92}
          onChange={handleLfoGraphChange}
        />

        <div className="drumsampler-editor__lfo-shapes">
          {LFO_SHAPES.map((shape) => (
            <button
              key={shape.id}
              type="button"
              className={`drumsampler-editor__shape-btn ${volumeLfo.shape === shape.id ? 'active' : ''}`}
              onClick={() => handleLfoChange('shape', shape.id)}
            >
              {shape.label}
            </button>
          ))}
        </div>

        <div className="drumsampler-editor__controls">
          <Slider
            label={isTr ? 'Gecikme (Delay)' : 'Delay'}
            value={volumeLfo.delay ?? 0}
            min={0}
            max={2000}
            step={1}
            curve={2}
            defaultValue={0}
            formatValue={formatMs}
            onChange={(value) => handleLfoChange('delay', value)}
          />
          <Slider
            label="Attack"
            value={volumeLfo.attack ?? 0}
            min={0}
            max={2000}
            step={1}
            curve={2}
            defaultValue={0}
            formatValue={formatMs}
            onChange={(value) => handleLfoChange('attack', value)}
          />
          <Slider
            label={isTr ? 'Miktar (Amount)' : 'Amount'}
            value={volumeLfo.amount ?? 50}
            min={-100}
            max={100}
            step={1}
            defaultValue={50}
            bipolar
            centerDetent
            formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}%`}
            onChange={(value) => handleLfoChange('amount', value)}
          />
          <Slider
            label={isTr ? 'Hız (Speed)' : 'Speed'}
            value={volumeLfo.speed ?? 2}
            min={0.1}
            max={20}
            step={0.1}
            logarithmic
            defaultValue={2}
            formatValue={(v) => `${v.toFixed(1)} Hz`}
            onChange={(value) => handleLfoChange('speed', value)}
          />
        </div>
      </div>
    </div>
  );
};

export default DrumSamplerEditor;
