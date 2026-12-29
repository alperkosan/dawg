import React, { useRef } from 'react';
import { Knob } from '@/components/controls';
import { BPMInput } from '@/components/controls/BPMInput';
import { CPUMonitor } from '@/components/monitors/CPUMonitor';
import HeaderMenu from '@/components/layout/HeaderMenu';
import { openAutomationMenu } from '@/components/automation/openMenu';
import { useHeard } from '@/lib/automation/heard';
import { tempoTarget } from '@/lib/automation/tempoMap';
import { BrandIcon } from '@/components/icons/BrandIcons';
import { PLAYBACK_MODES, PLAYBACK_STATES } from '@/config/constants';
import { keymap } from '@/config/keymapConfig';
import { useCompactStudio } from '@/hooks/useCompactStudio';
import { activePanel, isPanelVisible } from '@/lib/utils/windowManager';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { usePanelsStore } from '@/store/usePanelsStore';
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

const Button = ({ icon, label, caption, keys, open, className = '', ...rest }) => (
  <button type="button" className={`deck__button ${className}`} title={keys ? `${label} (${keys})` : label} aria-label={label} {...rest}>
    <BrandIcon name={icon} size={20} open={open} />
    {caption && <span>{caption}</span>}
  </button>
);

function Position({ label }) {
  const step = usePlaybackStore((s) => s.currentStep);
  return <span className="deck__position" title={label}>{formatPosition(step)}</span>;
}

function Tempo({ t }) {
  const bpm = usePlaybackStore((s) => s.bpm);
  const change = usePlaybackStore((s) => s.handleBpmChange);
  const target = tempoTarget(bpm);
  const heard = useHeard(target, bpm);
  const taps = useRef([]);
  const tap = () => {
    const now = performance.now();
    // A pause of two seconds starts a new count
    taps.current = [...(now - taps.current.at(-1) < 2000 ? taps.current : []), now].slice(-5);
    const beats = taps.current.length - 1;
    if (beats > 0) change(Math.min(999, Math.round((600000 * beats) / (now - taps.current[0])) / 10));
  };
  return (
    <div className="deck__tempo" data-moved={Math.abs(heard - bpm) > 0.05 || undefined} 
      onMouseDown={(e) => { if (e.button === 2) e.preventDefault(); /* the menu, not the typing */ }} onContextMenu={(e) => openAutomationMenu(e, target, bpm)}>
      <BPMInput value={bpm} heard={heard} onChange={change} precision={1} showPresets={false} showTapTempo={false} showButtons={false} />
      <HeaderMenu className="deck__unit" label={t('dock.tempoMenu')} width={232} button="BPM">
        {(close) => (
          <>
            <button type="button" className="deck__tap" onPointerDown={tap}>{t('dock.tap')}</button>
            <div className="deck__presets">
              {TEMPOS.map((tempo) => (
                <button key={tempo} type="button" aria-pressed={Math.abs(bpm - tempo) < 0.05} onClick={() => { change(tempo); close(); }}>{tempo}</button>
              ))}
            </div>
            <button type="button" className="deck__curve" onClick={(e) => { close(); openAutomationMenu(e, target, bpm); }}>{t('dock.tempoCurve')}</button>
          </>
        )}
      </HeaderMenu>
    </div>
  );
}

/** Only what the user hears; the Master fader in the mixer is the level of the song itself. */
function ListeningVolume({ label }) {
  const volume = usePlaybackStore((s) => s.listeningVolume);
  const change = usePlaybackStore((s) => s.setListeningVolume);
  return (
    <Knob size={30} value={volume} min={0} max={100} step={1} defaultValue={100} unit="%" showValue={false}
      onChange={change} aria-label={label} />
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
  const { isBrowserVisible, toggleBrowser, setBrowserVisible } = useFileBrowserStore();
  const compact = useCompactStudio();
  const active = activePanel(panels);
  const choosePanel = (id) => {
    if (!compact) return panels.togglePanel(id);
    setBrowserVisible(false);
    if (active !== id) panels.openPanel(id);
  };

  const isPlaying = playbackState === PLAYBACK_STATES.PLAYING;
  const playLabel = t(isPlaying ? 'toolbar.pause' : playbackState === PLAYBACK_STATES.PAUSED ? 'toolbar.resume' : 'toolbar.play');
  const windows = [
    ['arrangement-v2', 'arrangement', t('toolbar.arrangement')],
    ['channel-rack', 'channel-rack', t('toolbar.channelRack'), t('dock.channels')],
    ['piano-roll', 'piano-roll', t('toolbar.pianoRoll')],
    ['mixer', 'mixer', t('toolbar.mixer')],
  ];

  return (
    <div className={compact ? "deck deck--compact" : "deck"}>
      <div className="deck__group" data-transport onClick={e => {
        if (e.detail > 0) e.target.closest('.deck__button, .app-switch button')?.blur();
      }}>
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

      <div className="deck__group deck__windows">
        <Button icon="library" label={t('dock.library')} caption={compact && t('dock.library')}
          open={isBrowserVisible} aria-pressed={isBrowserVisible} onClick={toggleBrowser} />
        {windows.map(([id, icon, label, shortLabel]) => {
          const open = compact ? !isBrowserVisible && active === id : isPanelVisible(panels, id);
          return <Button key={id} icon={icon} label={label} caption={compact && (shortLabel || label)}
            keys={SHORTCUTS[id]} open={open} aria-pressed={open} onClick={() => choosePanel(id)} />;
        })}
      </div>

      <div className="deck__group deck__output">
        <CPUMonitor />
        <ListeningVolume label={t('dock.volume')} />
      </div>
    </div>
  );
}

export default TopToolbar;
