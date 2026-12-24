/**
 * Multi-Sample Editor
 * Editor for multi-sampled instruments (Piano, etc.)
 * Features: Sample list, waveform preview, keyboard
 */

import { fetchSound } from '@/lib/audio/fetchSound';
import { useEffect, useCallback, useState } from 'react';
import { Play, AlertTriangle, Music2 } from 'lucide-react';
import { getPreviewManager } from '@/lib/audio/preview';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import useInstrumentEditorStore from '@/store/useInstrumentEditorStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useLocale } from '@/store/useLocaleStore';
import { INSTRUMENT_CATEGORY_ICONS } from '@/config/brandAssets';
import { Slider } from '@/components/controls/base/Slider';
import { VelocityCurveType } from '@/lib/audio/instruments/sample/VelocityCurve';
import WaveformDisplay from '../WaveformDisplay';
import { CURSORS } from '@/lib/ui/cursorSystem';
import './MultiSampleEditor.css';

const VELOCITY_CURVES = [
  { id: VelocityCurveType.LINEAR, label: 'Linear', tr: 'Doğrusal', descEn: '1:1 natural velocity mapping', descTr: '1:1 doğal tuş hassasiyeti' },
  { id: VelocityCurveType.EXPONENTIAL, label: 'Soft', tr: 'Yumuşak', descEn: 'More expressive for gentle playing', descTr: 'Hafif tuşlarda daha hassas dinamik aralık' },
  { id: VelocityCurveType.LOGARITHMIC, label: 'Hard', tr: 'Sert', descEn: 'Punchier response on medium/hard hits', descTr: 'Orta/sert vuruşlarda daha güçlü tepki' },
  { id: VelocityCurveType.S_CURVE, label: 'S-Curve', tr: 'S-Eğrisi', descEn: 'Smooth mid-range control with gentle extremes', descTr: 'Orta bölgede pürüzsüz, uçlarda yumuşak geçiş' },
];

const VelocityCurveGraph = ({ curveType, onCycle }) => {
  const evalCurve = (x) => {
    if (curveType === VelocityCurveType.EXPONENTIAL) return Math.pow(x, 2.1);
    if (curveType === VelocityCurveType.LOGARITHMIC) return Math.pow(x, 0.45);
    if (curveType === VelocityCurveType.S_CURVE) return x * x * (3 - 2 * x);
    return x;
  };

  const w = 240;
  const h = 92;
  const pad = 10;
  const points = [];
  for (let i = 0; i <= 32; i++) {
    const u = i / 32;
    const x = pad + u * (w - pad * 2);
    const y = h - pad - evalCurve(u) * (h - pad * 2);
    points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  const areaPoints = `${pad},${h - pad} ${points.join(' ')} ${w - pad},${h - pad}`;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      onClick={onCycle}
      style={{
        width: '100%',
        height: 92,
        borderRadius: 8,
        background: 'var(--zenith-bg-primary)',
        border: '1px solid var(--zenith-border-subtle)',
        cursor: CURSORS.pointer,
        display: 'block',
        marginBottom: 10,
      }}
      title="Click to cycle curve"
    >
      {/* Diagonal 1:1 reference */}
      <line
        x1={pad}
        y1={h - pad}
        x2={w - pad}
        y2={pad}
        stroke="rgba(255,255,255,0.14)"
        strokeDasharray="3 3"
        strokeWidth="1"
      />
      <polygon points={areaPoints} fill="rgba(var(--zenith-accent-cool-rgb), 0.16)" />
      <polyline
        points={points.join(' ')}
        fill="none"
        stroke="var(--zenith-accent-cool)"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <text x={pad + 2} y={18} fill="var(--zenith-text-tertiary)" fontSize="9" fontFamily="monospace">
        OUT 127
      </text>
      <text x={w - pad - 2} y={h - 3} textAnchor="end" fill="var(--zenith-text-tertiary)" fontSize="9" fontFamily="monospace">
        IN 127
      </text>
    </svg>
  );
};

const MultiSampleEditor = ({ instrumentData: initialData }) => {
  const { locale } = useLocale();
  const isTr = locale === 'tr';
  // Get live instrumentData from store (reactive to changes)
  const instrumentData = useInstrumentEditorStore((state) => state.instrumentData) || initialData;
  const { updateParameter } = useInstrumentEditorStore();
  const { updateInstrument } = useInstrumentsStore();

  // Helper function to format sample names
  const formatSampleName = (sample) => {
    if (sample.url.startsWith('data:')) {
      // For AI-generated samples, show a friendly name
      return `AI Sample - ${sample.note}`;
    }
    // For regular files, extract filename
    return sample.url.split('/').pop();
  };

  const samples = instrumentData?.multiSamples || [];
  const [activeNote, setActiveNote] = useState(null);
  const [selectedSample, setSelectedSample] = useState(() => samples[0] || null);
  const [audioBuffer, setAudioBuffer] = useState(null);

  useEffect(() => {
    if (!selectedSample && samples.length > 0) {
      setSelectedSample(samples[0]);
    }
  }, [samples, selectedSample]);

  // ✅ TIME STRETCH: Get time stretch enabled state
  const timeStretchEnabled = instrumentData?.timeStretchEnabled || false;

  // ✅ SAMPLE START MODULATION: Get sample start modulation state
  const sampleStart = instrumentData?.sampleStart || 0;
  const sampleStartModulation = instrumentData?.sampleStartModulation || {
    enabled: false,
    source: 'envelope',
    depth: 0.5
  };

  // ✅ VELOCITY CURVE: Get velocity curve state
  const velocityCurveType = instrumentData?.velocityCurveType || VelocityCurveType.LINEAR;
  const velocityCurveOptions = instrumentData?.velocityCurveOptions || {};

  // ✅ SYMPATHETIC RESONANCE: Get resonance state
  const sympatheticResonanceEnabled = instrumentData?.sympatheticResonanceEnabled !== undefined
    ? instrumentData.sympatheticResonanceEnabled
    : true;
  const sympatheticResonanceGain = instrumentData?.sympatheticResonanceGain !== undefined
    ? instrumentData.sympatheticResonanceGain
    : 0.08;


  // Setup PreviewManager with current instrument
  // ✅ FIX: Only update when instrument ID changes, not when parameters change
  // This prevents re-creating the instrument when time stretch toggle is changed
  useEffect(() => {
    const audioEngine = AudioEngineGlobal.get();
    if (audioEngine?.audioContext && instrumentData?.id) {
      // ✅ FX CHAIN: Pass audioEngine to PreviewManager for mixer routing
      const previewManager = getPreviewManager(audioEngine.audioContext, audioEngine);
      previewManager.setInstrument(instrumentData);
    }
  }, [instrumentData?.id]); // ✅ FIX: Only depend on instrument ID, not entire instrumentData

  // Load audio buffer when sample is selected
  useEffect(() => {
    if (!selectedSample) {
      setAudioBuffer(null);
      return;
    }

    const loadAudio = async () => {
      try {
        const audioEngine = AudioEngineGlobal.get();
        if (!audioEngine?.audioContext) return;

        const response = await fetchSound(selectedSample.url);
        const arrayBuffer = await response.arrayBuffer();
        const buffer = await audioEngine.audioContext.decodeAudioData(arrayBuffer);

        setAudioBuffer(buffer);
        console.log('✅ Sample buffer loaded:', selectedSample.note);
      } catch (error) {
        console.error('❌ Failed to load sample:', error);
      }
    };

    loadAudio();
  }, [selectedSample]);

  // Play sample preview
  const handleSamplePreview = useCallback((midiNote) => {
    const previewManager = getPreviewManager();
    if (previewManager) {
      previewManager.previewNote(midiNote, 100, 2.0); // 2 second preview
    }
  }, []);

  // Preview keyboard handlers
  const handleNoteOn = useCallback((note, octave) => {
    const previewManager = getPreviewManager();
    if (previewManager) {
      const pitch = note + octave;
      previewManager.previewNote(pitch, 100, null); // Sustain until released
      setActiveNote(pitch);
    }
  }, []);

  const handleNoteOff = useCallback(() => {
    const previewManager = getPreviewManager();
    if (previewManager) {
      if (activeNote) {
        const map = { 'C': 0, 'C#': 1, 'D': 2, 'D#': 3, 'E': 4, 'F': 5, 'F#': 6, 'G': 7, 'G#': 8, 'A': 9, 'A#': 10, 'B': 11 };
        const name = activeNote.replace(/[0-9-]/g, '');
        const octave = parseInt(activeNote.replace(/[^0-9-]/g, ''), 10) || 4;
        const midi = (octave + 1) * 12 + (map[name] ?? 0);
        previewManager.stopNote(midi);
      } else {
        previewManager.stopPreview();
      }
      setActiveNote(null);
    }
  }, [activeNote]);

  // ✅ TIME STRETCH: Handle time stretch toggle
  const handleTimeStretchToggle = useCallback(async (enabled) => {
    if (!instrumentData?.id) return;

    // Update store
    updateParameter('timeStretchEnabled', enabled);

    // Update instrument in store
    updateInstrument(instrumentData.id, { timeStretchEnabled: enabled });

    // Update audio engine instrument
    const audioEngine = AudioEngineGlobal.get();
    if (audioEngine && instrumentData.id) {
      const instrument = audioEngine.instruments.get(instrumentData.id);
      if (instrument && typeof instrument.timeStretchEnabled !== 'undefined') {
        instrument.timeStretchEnabled = enabled;
        // Re-initialize time stretcher if needed
        if (enabled && !instrument.timeStretcher) {
          // ✅ FIX: Use dynamic import instead of require
          const { TimeStretcher } = await import('@/lib/audio/dsp/TimeStretcher');
          instrument.timeStretcher = new TimeStretcher(audioEngine.audioContext);
          // Inject into voices
          if (instrument.voicePool) {
            instrument.voicePool.voices.forEach(voice => {
              voice.timeStretcher = instrument.timeStretcher;
              voice.timeStretchEnabled = true;
            });
          }
        }
      }
    }

    console.log(`🎚️ Time stretch ${enabled ? 'enabled' : 'disabled'} for ${instrumentData.name}`);
  }, [instrumentData, updateParameter, updateInstrument]);

  // ✅ SAMPLE START MODULATION: Handle parameter changes
  const handleSampleStartChange = useCallback((value) => {
    if (!instrumentData?.id) return;
    updateParameter('sampleStart', value);
    updateInstrument(instrumentData.id, { sampleStart: value });
  }, [instrumentData, updateParameter, updateInstrument]);

  const handleSampleStartModulationChange = useCallback((updates) => {
    if (!instrumentData?.id) return;
    const newModulation = { ...sampleStartModulation, ...updates };
    updateParameter('sampleStartModulation', newModulation);
    updateInstrument(instrumentData.id, { sampleStartModulation: newModulation });
  }, [instrumentData, sampleStartModulation, updateParameter, updateInstrument]);

  // ✅ VELOCITY CURVE: Handle velocity curve changes
  const handleVelocityCurveChange = useCallback((curveType) => {
    if (!instrumentData?.id) return;
    updateParameter('velocityCurveType', curveType);
    updateInstrument(instrumentData.id, { velocityCurveType: curveType });

    // Update audio engine instrument
    const audioEngine = AudioEngineGlobal.get();
    if (audioEngine && instrumentData.id) {
      const instrument = audioEngine.instruments.get(instrumentData.id);
      if (instrument) {
        instrument.velocityCurveType = curveType;
      }
    }

    console.log(`🎹 Velocity curve changed to: ${curveType}`);
  }, [instrumentData, updateParameter, updateInstrument]);

  const activeCurveInfo = VELOCITY_CURVES.find((c) => c.id === velocityCurveType) || VELOCITY_CURVES[0];

  const handleCycleVelocityCurve = () => {
    const idx = VELOCITY_CURVES.findIndex((c) => c.id === velocityCurveType);
    const next = VELOCITY_CURVES[(idx + 1) % VELOCITY_CURVES.length];
    handleVelocityCurveChange(next.id);
  };

  return (
    <div className="multisample-editor">
      <div className="multisample-editor__section">
        <div className="multisample-editor__section-title">
          {isTr ? `Örnekler (${samples.length})` : `Samples (${samples.length})`}
        </div>
        <div className="multisample-editor__sample-list">
          {samples.map((sample, index) => (
            <div
              key={index}
              className={`multisample-editor__sample ${selectedSample === sample ? 'multisample-editor__sample--selected' : ''}`}
              onClick={() => setSelectedSample(sample)}
            >
              <div className="multisample-editor__sample-icon">
                <img
                  src={INSTRUMENT_CATEGORY_ICONS.multiSampler}
                  alt={sample.note}
                  width={30}
                  height={30}
                  style={{ width: 30, height: 30, borderRadius: 6, objectFit: 'cover' }}
                />
              </div>
              <div className="multisample-editor__sample-info">
                <div className="multisample-editor__sample-name">
                  {formatSampleName(sample)}
                </div>
                <div className="multisample-editor__sample-meta">
                  {sample.note} • MIDI {sample.midiNote}
                </div>
              </div>
              <button
                type="button"
                className="multisample-editor__sample-action"
                onClick={(e) => {
                  e.stopPropagation();
                  handleSamplePreview(sample.midiNote);
                }}
                title={isTr ? 'Ön Dinle' : 'Preview'}
              >
                <Play size={13} />
              </button>
            </div>
          ))}
        </div>
      </div>

      {selectedSample && (
        <div className="multisample-editor__section">
          <div className="multisample-editor__section-title">
            {isTr ? `Dalga Formu — ${selectedSample.note}` : `Waveform — ${selectedSample.note}`}
          </div>
          <WaveformDisplay
            audioBuffer={audioBuffer}
            currentTime={0}
            isPlaying={false}
            height={108}
          />
        </div>
      )}

      <div className="multisample-editor__section">
        <div className="multisample-editor__section-title">
          {isTr ? 'Ön Dinleme Klavyesi' : 'Preview Keyboard'}
        </div>
        <div className="multisample-editor__keyboard">
          {['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].map((note) => {
            const pitch = note + '4';
            const isActive = activeNote === pitch;
            return (
              <button
                key={note}
                type="button"
                className={`multisample-editor__key ${note.includes('#') ? 'multisample-editor__key--black' : 'multisample-editor__key--white'} ${isActive ? 'multisample-editor__key--active' : ''}`}
                onMouseDown={() => handleNoteOn(note, '4')}
                onMouseUp={handleNoteOff}
                onMouseLeave={handleNoteOff}
              >
                {!note.includes('#') && <span className="multisample-editor__key-label">{note}</span>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="multisample-editor__dual-grid">
        <div className="multisample-editor__section">
          <div className="multisample-editor__section-title">
            {isTr ? 'Başlangıç & Modülasyon' : 'Sample Start'}
          </div>
          <div className="multisample-editor__sample-start">
            <Slider
              label={isTr ? 'Başlangıç Kaydırma' : 'Start Offset'}
              value={sampleStart}
              min={0}
              max={1}
              step={0.001}
              defaultValue={0}
              formatValue={(v) => `${(v * 100).toFixed(1)}%`}
              onChange={handleSampleStartChange}
            />

            <div className="multisample-editor__modulation-toggle">
              <label className="multisample-editor__modulation-label">
                <input
                  type="checkbox"
                  checked={sampleStartModulation.enabled}
                  onChange={(e) => handleSampleStartModulationChange({ enabled: e.target.checked })}
                  className="multisample-editor__modulation-checkbox"
                />
                <span>{isTr ? 'Modülasyonu Etkinleştir' : 'Enable Modulation'}</span>
              </label>
            </div>

            {sampleStartModulation.enabled && (
              <div className="multisample-editor__modulation-controls">
                <div className="multisample-editor__modulation-source">
                  <label>{isTr ? 'Kaynak:' : 'Source:'}</label>
                  <select
                    value={sampleStartModulation.source}
                    onChange={(e) => handleSampleStartModulationChange({ source: e.target.value })}
                    className="multisample-editor__modulation-select"
                  >
                    <option value="envelope">Envelope</option>
                    <option value="lfo" disabled>LFO ({isTr ? 'Yakında' : 'Coming Soon'})</option>
                  </select>
                </div>

                <Slider
                  label={isTr ? 'Modülasyon Derinliği' : 'Modulation Depth'}
                  value={sampleStartModulation.depth}
                  min={0}
                  max={1}
                  step={0.01}
                  defaultValue={0.5}
                  formatValue={(v) => `${(v * 100).toFixed(0)}%`}
                  onChange={(value) => handleSampleStartModulationChange({ depth: value })}
                />
              </div>
            )}
          </div>
        </div>

        <div className="multisample-editor__section">
          <div className="multisample-editor__section-title">
            {isTr ? 'Tuş Hassasiyeti Eğrisi (Velocity)' : 'Velocity Curve'}
          </div>
          <VelocityCurveGraph curveType={velocityCurveType} onCycle={handleCycleVelocityCurve} />
          <div className="multisample-editor__curve-pills">
            {VELOCITY_CURVES.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`multisample-editor__curve-pill ${velocityCurveType === c.id ? 'active' : ''}`}
                onClick={() => handleVelocityCurveChange(c.id)}
              >
                {isTr ? c.tr : c.label}
              </button>
            ))}
          </div>
          <div className="multisample-editor__velocity-curve-info" style={{ marginTop: 8 }}>
            <p>{isTr ? activeCurveInfo.descTr : activeCurveInfo.descEn}</p>
          </div>
        </div>
      </div>

      <div className="multisample-editor__section">
        <div className="multisample-editor__section-title">Time Stretch</div>
        <div className="multisample-editor__time-stretch">
          <label className="multisample-editor__time-stretch-label">
            <input
              type="checkbox"
              checked={timeStretchEnabled}
              onChange={(e) => handleTimeStretchToggle(e.target.checked)}
              className="multisample-editor__time-stretch-checkbox"
            />
            <span>{isTr ? 'Süreyi Koru (Time Stretching)' : 'Enable Time Stretching'}</span>
          </label>
          <div className="multisample-editor__time-stretch-info">
            <p>
              {isTr
                ? 'Etkinleştirildiğinde nota yüksekliği değişse de sample süresi korunur.'
                : "When enabled, pitch changes won't affect sample duration."}
            </p>
            <p className="multisample-editor__time-stretch-warning" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <AlertTriangle size={13} />
              <span>
                {isTr
                  ? 'İlk çalmada tamponlar önbelleğe alınırken standart pitch-shift kullanılabilir.'
                  : 'First playback may use playbackRate fallback while buffers cache.'}
              </span>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default MultiSampleEditor;
