import React from 'react';
import {
  MousePointer,
  Scissors,
  Repeat,
  Trash2,
  Crop,
  RotateCcw,
  Waves,
  ArrowLeftRight,
  Play,
  Square,
} from 'lucide-react';
import { useLocale } from '@/store/useLocaleStore';

const ToolButton = ({ label, icon: Icon, isActive, onClick, disabled }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className={`workbench-tool ${isActive ? 'active' : ''}`}
    title={label}
  >
    <Icon size={14} />
    <span>{label}</span>
  </button>
);

export const WaveformToolbar = ({
  activeTool,
  onToolChange,
  onAction,
  precomputed = {},
  onPrecomputedChange,
  hasSelection = false,
  readOnly = false,
  isPlaying = false,
  onPreviewToggle,
}) => {
  const { t } = useLocale();

  return (
    <div className="waveform-toolbar">
      {/* Mode Tools */}
      <div className="waveform-toolbar__group">
        {typeof onPreviewToggle === 'function' && (
          <button
            type="button"
            className={`workbench-preview-btn ${isPlaying ? 'active' : ''}`}
            onClick={onPreviewToggle}
            title={isPlaying ? t('sampleEd.stop') : t('sampleEd.play')}
          >
            {isPlaying ? <Square size={13} /> : <Play size={13} />}
            <span>{isPlaying ? t('sampleEd.stop') : t('sampleEd.play')}</span>
          </button>
        )}

        <div className="waveform-toolbar__seg">
          <ToolButton
            label={t('sampleEd.select')}
            icon={MousePointer}
            isActive={activeTool === 'select'}
            onClick={() => onToolChange('select')}
          />
          <ToolButton
            label={t('sampleEd.slice')}
            icon={Scissors}
            isActive={activeTool === 'slice'}
            onClick={() => onToolChange('slice')}
          />
          <ToolButton
            label={t('sampleEd.loopTool')}
            icon={Repeat}
            isActive={activeTool === 'loop'}
            onClick={() => onToolChange('loop')}
          />
        </div>
      </div>

      {/* Inline Sample DSP Switches */}
      {typeof onPrecomputedChange === 'function' && (
        <div className="waveform-toolbar__group">
          <button
            type="button"
            className={`workbench-dsp-chip ${precomputed.reverse ? 'active' : ''}`}
            onClick={() => onPrecomputedChange('reverse', !precomputed.reverse)}
            disabled={readOnly}
            title={t('sampleEd.reverse')}
          >
            <RotateCcw size={13} />
            <span>{t('sampleEd.reverse')}</span>
          </button>
          <button
            type="button"
            className={`workbench-dsp-chip ${precomputed.normalize ? 'active' : ''}`}
            onClick={() => onPrecomputedChange('normalize', !precomputed.normalize)}
            disabled={readOnly}
            title={t('sampleEd.normalize')}
          >
            <Waves size={13} />
            <span>{t('sampleEd.normalize')}</span>
          </button>
          <button
            type="button"
            className={`workbench-dsp-chip ${precomputed.reversePolarity ? 'active' : ''}`}
            onClick={() => onPrecomputedChange('reversePolarity', !precomputed.reversePolarity)}
            disabled={readOnly}
            title={t('sampleEd.invert')}
          >
            <ArrowLeftRight size={13} />
            <span>{t('sampleEd.invert')}</span>
          </button>
        </div>
      )}

      {/* Selection Actions */}
      <div className="waveform-toolbar__group">
        <button
          type="button"
          className="workbench-action-btn"
          onClick={() => onAction('trim')}
          disabled={!hasSelection || readOnly}
          title={t('sampleEd.trim')}
        >
          <Crop size={14} />
          <span>{t('sampleEd.trim')}</span>
        </button>
        <button
          type="button"
          className="workbench-action-btn"
          onClick={() => onAction('delete')}
          disabled={!hasSelection}
          title={t('sampleEd.clearSel')}
        >
          <Trash2 size={14} />
          <span>{t('sampleEd.clearSel')}</span>
        </button>
      </div>
    </div>
  );
};
