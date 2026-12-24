import React, { useRef } from 'react';
import { Knob } from '@/components/controls';
import { BPMInput } from '@/components/controls/BPMInput';
import { CPUMonitor } from '@/components/monitors/CPUMonitor';
import HeaderMenu from '@/components/layout/HeaderMenu';
import { BrandIcon } from '@/components/icons/BrandIcons';
import { PLAYBACK_MODES, PLAYBACK_STATES } from '@/config/constants';
import { keymap } from '@/config/keymapConfig';
import { isPanelVisible } from '@/lib/utils/windowManager';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { useFileBrowserStore } from '@/store/useFileBrowserStore';
import { useLocale } from '@/store/useLocaleStore';
import './TopToolbar.css';

const SHORTCUTS = Object.fromEntries(Object.values(keymap.windows.bindings).map((b) => [b.panelId, b.default]));

const TEMPOS = [70, 80, 90, 100, 110, 120, 125, 128, 130, 140, 145, 150, 160, 170, 174];

// Song position is kept in sixteenths: show bar:beat:sixteenth
const formatPosition = (position) => {
  const step = Math.floor(position || 0);
  return `${Math.floor(step / 16) + 1}:${Math.floor((step % 16) / 4) + 1}:${(step % 4) + 1}`;
};

const formatDb = (db) => (db <= -59.5 ? '-∞ dB' : `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`);

const Button = ({ icon, label, keys, open, className = '', ...rest }) => (
  <button type="button" className={`deck__button ${className}`} title={keys ? `${label} (${keys})` : label} aria-label={label} {...rest}>
    <BrandIcon name={icon} size={20} open={open} />
  </button>
);

function Position({ label }) {
  const step = usePlaybackStore((s) => s.currentStep);
  return <span className="deck__position" title={label}>{formatPosition(step)}</span>;
}

function Tempo({ t }) {
  const bpm = usePlaybackStore((s) => s.bpm);
  const change = usePlaybackStore((s) => s.handleBpmChange);
  const taps = useRef([]);
  const tap = () => {
    const now = performance.now();
    // A pause of two seconds starts a new count
    taps.current = [...(now - taps.current.at(-1) < 2000 ? taps.current : []), now].slice(-5);
    const beats = taps.current.length - 1;
    if (beats > 0) change(Math.min(999, Math.round((600000 * beats) / (now - taps.current[0])) / 10));
  };
  return (
    <div className="deck__tempo">
      <BPMInput value={bpm} onChange={change} precision={1} showPresets={false} showTapTempo={false} showButtons={false} />
      <HeaderMenu className="deck__unit" label={t('dock.tempoMenu')} width={232} button="BPM">
        {(close) => (
          <>
            <button type="button" className="deck__tap" onPointerDown={tap}>{t('dock.tap')}</button>
            <div className="deck__presets">
              {TEMPOS.map((tempo) => (
                <button key={tempo} type="button" aria-pressed={Math.abs(bpm - tempo) < 0.05} onClick={() => { change(tempo); close(); }}>{tempo}</button>
              ))}
            </div>
          </>
        )}
      </HeaderMenu>
    </div>
  );
}

function MainVolume({ label }) {
  // The same value as the Master fader in the mixer; the knob's own tooltip gives it in dB
  const volume = useMixerStore((s) => s.mixerTracks.find((track) => track.id === 'master')?.volume ?? 0);
  const change = useMixerStore((s) => s.handleMixerParamChange);
  return (
    <Knob size={30} value={volume} min={-60} max={12} defaultValue={0} precision={1} showValue={false}
      valueFormatter={formatDb} onChange={(value) => change('master', 'volume', value)} aria-label={label} />
  );
}

/** Second row of the studio: play controls on the left, windows in the middle, output on the right. */
function TopToolbar() {
  const { t } = useLocale();
  const playbackMode = usePlaybackStore((s) => s.playbackMode);
  const playbackState = usePlaybackStore((s) => s.playbackState);
  const loopEnabled = usePlaybackStore((s) => s.loopEnabled);
  const {
    setPlaybackMode, setLoopEnabled, togglePlayPause, handleStop,
  } = usePlaybackStore.getState();

  const panels = usePanelsStore();
  const { isBrowserVisible, toggleBrowser } = useFileBrowserStore();

  const isPlaying = playbackState === PLAYBACK_STATES.PLAYING;
  const playLabel = t(isPlaying ? 'toolbar.pause' : playbackState === PLAYBACK_STATES.PAUSED ? 'toolbar.resume' : 'toolbar.play');
  const windows = [
    ['arrangement-v2', 'arrangement', t('toolbar.arrangement')],
    ['channel-rack', 'channel-rack', t('toolbar.channelRack')],
    ['piano-roll', 'piano-roll', t('toolbar.pianoRoll')],
    ['mixer', 'mixer', t('toolbar.mixer')],
  ];

  return (
    <div className="deck">
      <div className="deck__group">
        <Button icon={isPlaying ? 'pause' : 'play'} label={playLabel} className="deck__play" data-state={playbackState} onClick={togglePlayPause} />
        <Button icon="stop" label={t('toolbar.stop')} onClick={handleStop} />
        <Button icon="loop" label={t(loopEnabled ? 'toolbar.loopOn' : 'toolbar.loopOff')} aria-pressed={loopEnabled}
          onClick={() => setLoopEnabled(!loopEnabled)} />
        <div className="app-switch">
          {[[PLAYBACK_MODES.PATTERN, t('toolbar.pattern')], [PLAYBACK_MODES.SONG, t('toolbar.song')]].map(([mode, label]) => (
            <button key={mode} type="button" aria-pressed={playbackMode === mode} onClick={() => setPlaybackMode(mode)}>{label}</button>
          ))}
        </div>
        <Position label={t('dock.position')} />
        <Tempo t={t} />
      </div>

      <div className="deck__group">
        <Button icon="library" label={t('dock.library')} open={isBrowserVisible} aria-pressed={isBrowserVisible} onClick={toggleBrowser} />
        {windows.map(([id, icon, label]) => {
          const open = isPanelVisible(panels, id);
          return <Button key={id} icon={icon} label={label} keys={SHORTCUTS[id]} open={open} aria-pressed={open} onClick={() => panels.togglePanel(id)} />;
        })}
      </div>

      <div className="deck__group deck__output">
        <CPUMonitor />
        <MainVolume label={t('dock.volume')} />
      </div>
    </div>
  );
}

export default TopToolbar;
