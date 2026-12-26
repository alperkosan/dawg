import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Sparkles, Sliders, Play, Square } from 'lucide-react';
import TabButton from '@/components/common/TabButton';
import { Knob } from '@/components/controls';
import { FilterCurveCanvas } from '@/components/controls/canvas/FilterCurveCanvas';
import EffectSwitch from '@/components/controls/base/EffectSwitch';
import EffectsPanel from './EffectsPanel';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { useLocale } from '@/store/useLocaleStore';
import { EffectFactory } from '@/lib/audio/effects';
import { v4 as uuidv4 } from 'uuid';

const FILTER_TYPES = [
  { id: 'lowpass', label: 'LP' },
  { id: 'highpass', label: 'HP' },
  { id: 'bandpass', label: 'BP' },
  { id: 'notch', label: 'Notch' },
];

const ADSRCanvas = ({ attack, decay, sustain, release, onChange }) => {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const { width, height } = canvas;

    ctx.clearRect(0, 0, width, height);

    // Subtle grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const y = (height / 4) * i;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    const sustainLevel = Math.min(Math.max(sustain / 100, 0), 1);
    const attackTime = Math.max(attack, 1);
    const decayTime = Math.max(decay, 1);
    const releaseTime = Math.max(release, 1);
    const sustainTime = Math.max(width - (attackTime + decayTime + releaseTime), width * 0.25);
    const total = attackTime + decayTime + releaseTime + sustainTime;

    const attackX = (attackTime / total) * width;
    const decayX = attackX + (decayTime / total) * width;
    const releaseStartX = width - (releaseTime / total) * width;
    const sustainY = Math.max(10, height - sustainLevel * (height - 14) - 4);

    // Gradient fill under curve
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, 'rgba(78, 205, 196, 0.35)');
    grad.addColorStop(1, 'rgba(78, 205, 196, 0.02)');

    ctx.beginPath();
    ctx.moveTo(0, height);
    ctx.lineTo(attackX, 10);
    ctx.lineTo(decayX, sustainY);
    ctx.lineTo(releaseStartX, sustainY);
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // Curve stroke
    ctx.beginPath();
    ctx.strokeStyle = '#4ECDC4';
    ctx.lineWidth = 2;
    ctx.moveTo(0, height);
    ctx.lineTo(attackX, 10);
    ctx.lineTo(decayX, sustainY);
    ctx.lineTo(releaseStartX, sustainY);
    ctx.lineTo(width, height);
    ctx.stroke();

    // Control dots
    [
      [attackX, 10],
      [decayX, sustainY],
      [releaseStartX, sustainY],
    ].forEach(([cx, cy]) => {
      ctx.beginPath();
      ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    });
  }, [attack, decay, sustain, release]);

  const handlePointer = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    const { width, height } = rect;

    if (x < width * 0.25) {
      onChange('attack', Math.round((x / (width * 0.25)) * 1000));
    } else if (x < width * 0.5) {
      onChange('decay', Math.round(((x - width * 0.25) / (width * 0.25)) * 2000));
      onChange('sustain', Math.round((1 - y / height) * 100));
    } else if (x < width * 0.75) {
      onChange('sustain', Math.round((1 - y / height) * 100));
    } else {
      onChange('release', Math.round(((x - width * 0.75) / (width * 0.25)) * 2000));
    }
  };

  return (
    <canvas
      ref={canvasRef}
      width={360}
      height={78}
      onPointerDown={handlePointer}
      onPointerMove={(e) => e.buttons === 1 && handlePointer(e)}
      className="adsr-mini-canvas"
    />
  );
};

export const ControlDeck = ({ instrument, track, isPlaying, onPreviewToggle, onParamChange }) => {
  const { t } = useLocale();
  const [activeTab, setActiveTab] = useState('main');
  const updateInstrument = useInstrumentsStore((state) => state.updateInstrument);
  const mixerTracks = useMixerStore((state) => state.mixerTracks);

  const envelopePreview = useMemo(
    () => ({
      attack: instrument.attack ?? 5,
      decay: instrument.decay ?? 100,
      sustain: instrument.sustain ?? 100,
      release: instrument.release ?? 50,
    }),
    [instrument.attack, instrument.decay, instrument.sustain, instrument.release]
  );

  const handleParamChangeWithEngine = (param, value) => {
    onParamChange(param, value);

    const engineParams = [
      'volume',
      'pitchOffset',
      'cutItself',
      'envelopeEnabled',
      'attack',
      'decay',
      'sustain',
      'release',
      'filterType',
      'filterCutoff',
      'filterResonance',
    ];

    if (engineParams.includes(param)) {
      const audioEngine = AudioEngineGlobal.get();
      const audioInstrument = audioEngine?.instruments?.get(instrument.id);
      if (audioInstrument && typeof audioInstrument.updateParameters === 'function') {
        audioInstrument.updateParameters({ [param]: value });
      }
    }
  };

  // Touching a time is asking for the envelope
  const handleEnvelopeChange = (param, value) => {
    if (!instrument.envelopeEnabled) handleParamChangeWithEngine('envelopeEnabled', true);
    handleParamChangeWithEngine(param, value);
  };

  const handleMixerTrackChange = (newTrackId) => {
    updateInstrument(instrument.id, { mixerTrackId: newTrackId });
    const audioEngine = AudioEngineGlobal.get();
    if (audioEngine && newTrackId) {
      audioEngine.routeInstrumentToInsert?.(instrument.id, newTrackId);
    }
  };

  const syncEffectChain = (updatedChain) => {
    updateInstrument(instrument.id, { effectChain: updatedChain });
    const audioEngine = AudioEngineGlobal.get();
    const audioInstrument = audioEngine?.instruments?.get(instrument.id);
    if (audioInstrument && typeof audioInstrument.setEffectChain === 'function') {
      audioInstrument.setEffectChain(updatedChain);
      if (instrument.mixerTrackId) {
        audioEngine.reconnectInstrumentToTrack?.(instrument.id, instrument.mixerTrackId);
      }
    }
  };

  const getDefaultEffectParameters = (effectType) => {
    const workletDef = EffectFactory.workletEffects?.[effectType];
    if (workletDef?.params) {
      const params = {};
      Object.keys(workletDef.params).forEach((key) => {
        params[key] = {
          ...workletDef.params[key],
          value: workletDef.params[key].defaultValue,
        };
      });
      return params;
    }
    return {};
  };

  const handleEffectAdd = (effectType) => {
    const currentChain = instrument.effectChain || [];
    const newEffect = {
      id: uuidv4(),
      type: effectType,
      name: EffectFactory.workletEffects?.[effectType]?.displayName || effectType,
      parameters: getDefaultEffectParameters(effectType),
      enabled: true,
    };
    syncEffectChain([...currentChain, newEffect]);
  };

  const handleEffectRemove = (effectId) => {
    const currentChain = instrument.effectChain || [];
    syncEffectChain(currentChain.filter((e) => e.id !== effectId));
  };

  const handleEffectToggle = (effectId) => {
    const currentChain = instrument.effectChain || [];
    const updatedChain = currentChain.map((effect) =>
      effect.id === effectId ? { ...effect, enabled: !(effect.enabled ?? true) } : effect
    );
    syncEffectChain(updatedChain);
  };

  const handleEffectUpdate = (effectId, paramName, value) => {
    const currentChain = instrument.effectChain || [];
    const updatedChain = currentChain.map((effect) => {
      if (effect.id !== effectId) return effect;
      return {
        ...effect,
        parameters: {
          ...effect.parameters,
          [paramName]: { ...effect.parameters?.[paramName], value },
        },
      };
    });
    syncEffectChain(updatedChain);
  };

  const activeFilterType = instrument.filterType || 'lowpass';
  const fxCount = (instrument.effectChain || []).length;

  return (
    <div className="control-deck">
      <div className="control-deck__tabs">
        <div className="control-deck__tabs-left">
          <TabButton
            label={t('sampleEd.tabMain')}
            icon={Sliders}
            isActive={activeTab === 'main'}
            onClick={() => setActiveTab('main')}
          />
          <TabButton
            label={`${t('sampleEd.tabEffects')}${fxCount > 0 ? ` (${fxCount})` : ''}`}
            icon={Sparkles}
            isActive={activeTab === 'effects'}
            onClick={() => setActiveTab('effects')}
          />
        </div>

        {typeof onPreviewToggle === 'function' && (
          <button
            type="button"
            className={`workbench-preview-btn ${isPlaying ? 'active' : ''}`}
            onClick={onPreviewToggle}
          >
            {isPlaying ? <Square size={12} /> : <Play size={12} />}
            <span>{isPlaying ? t('sampleEd.stop') : t('sampleEd.play')}</span>
          </button>
        )}
      </div>

      <div className="control-deck__content">
        {activeTab === 'main' && (
          <div className="control-deck__cards">
            {/* Card 1: Routing & Level & Pitch */}
            <section className="deck-card">
              <h4 className="deck-card__title">{t('sampleEd.routing')}</h4>

              <div className="deck-card__field">
                <label className="deck-card__label">{t('sampleEd.mixerChannel')}</label>
                <select
                  value={instrument.mixerTrackId || ''}
                  onChange={(e) => handleMixerTrackChange(e.target.value)}
                  className="sample-deck-select"
                >
                  <option value="">{t('sampleEd.selectChannel')}</option>
                  {mixerTracks.map((tr) => (
                    <option key={tr.id} value={tr.id}>
                      {tr.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="deck-card__knobs-row">
                <Knob
                  label={t('sampleEd.gain')}
                  value={instrument.volume ?? 0}
                  onChange={(v) => handleParamChangeWithEngine('volume', v)}
                  min={-48}
                  max={12}
                  defaultValue={0}
                  unit="dB"
                />
                <Knob
                  label={t('sampleEd.pitch')}
                  value={instrument.pitchOffset ?? 0}
                  onChange={(v) => handleParamChangeWithEngine('pitchOffset', v)}
                  min={-24}
                  max={24}
                  defaultValue={0}
                  unit="st"
                />
              </div>

              <div className="deck-card__switch-row">
                <EffectSwitch
                  label={t('sampleEd.cutItself')}
                  isActive={!!instrument.cutItself}
                  onClick={() => handleParamChangeWithEngine('cutItself', !instrument.cutItself)}
                />
              </div>
            </section>

            {/* Card 2: ADSR Envelope */}
            <section className="deck-card">
              <h4 className="deck-card__title">{t('sampleEd.envelope')}</h4>
              <ADSRCanvas
                {...envelopePreview}
                onChange={handleEnvelopeChange}
              />
              <div className="deck-card__knobs-4">
                <Knob
                  label="Attack"
                  value={instrument.attack ?? 5}
                  onChange={(v) => handleEnvelopeChange('attack', v)}
                  min={0}
                  max={1000}
                  defaultValue={5}
                  unit="ms"
                />
                <Knob
                  label="Decay"
                  value={instrument.decay ?? 100}
                  onChange={(v) => handleEnvelopeChange('decay', v)}
                  min={0}
                  max={2000}
                  defaultValue={100}
                  unit="ms"
                />
                <Knob
                  label="Sustain"
                  value={instrument.sustain ?? 100}
                  onChange={(v) => handleEnvelopeChange('sustain', v)}
                  min={0}
                  max={100}
                  defaultValue={100}
                  unit="%"
                />
                <Knob
                  label="Release"
                  value={instrument.release ?? 50}
                  onChange={(v) => handleEnvelopeChange('release', v)}
                  min={0}
                  max={2000}
                  defaultValue={50}
                  unit="ms"
                />
              </div>
            </section>

            {/* Card 3: Filter with Interactive X/Y Frequency Response Graph */}
            <section className="deck-card">
              <h4 className="deck-card__title">{t('sampleEd.filter')}</h4>

              <FilterCurveCanvas
                filterType={activeFilterType}
                cutoff={instrument.filterCutoff ?? 20000}
                resonance={instrument.filterResonance ?? 1}
                envAmount={0}
                height={88}
                onChange={({ cutoff, resonance }) => {
                  if (cutoff !== undefined) handleParamChangeWithEngine('filterCutoff', cutoff);
                  if (resonance !== undefined) handleParamChangeWithEngine('filterResonance', Math.max(0.1, resonance));
                }}
              />

              <div className="deck-card__field">
                <div className="filter-type-pills">
                  {FILTER_TYPES.map((ft) => (
                    <button
                      key={ft.id}
                      type="button"
                      className={`filter-type-pill ${activeFilterType === ft.id ? 'active' : ''}`}
                      onClick={() => handleParamChangeWithEngine('filterType', ft.id)}
                    >
                      {ft.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="deck-card__knobs-row">
                <Knob
                  label={t('sampleEd.cutoff')}
                  value={instrument.filterCutoff ?? 20000}
                  onChange={(v) => handleParamChangeWithEngine('filterCutoff', v)}
                  min={20}
                  max={20000}
                  defaultValue={20000}
                  logarithmic
                  unit="Hz"
                />
                <Knob
                  label={t('sampleEd.resonance')}
                  value={instrument.filterResonance ?? 1}
                  onChange={(v) => handleParamChangeWithEngine('filterResonance', v)}
                  min={0.1}
                  max={20}
                  defaultValue={1}
                  step={0.1}
                />
              </div>
            </section>
          </div>
        )}

        {activeTab === 'effects' && (
          <EffectsPanel
            instrument={instrument}
            onEffectAdd={handleEffectAdd}
            onEffectRemove={handleEffectRemove}
            onEffectToggle={handleEffectToggle}
            onEffectUpdate={handleEffectUpdate}
          />
        )}
      </div>
    </div>
  );
};
