import React, { useEffect, useMemo } from 'react';
import { ChevronDown, Mic } from 'lucide-react';
import HeaderMenu from './HeaderMenu';
import { BrandIcon } from '@/components/icons/BrandIcons';
import { useThemeStore, THEME_CATEGORIES } from '@/store/useThemeStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { pickMidiTarget, useMidiInputStore } from '@/store/useMidiInputStore';
import { useAudioOutputStore } from '@/store/useAudioOutputStore';
import EventBus from '@/lib/core/EventBus';
import { useLocale } from '@/store/useLocaleStore';

/** Everything set once and left alone: theme, language, audio, shortcuts. */
export default function SettingsMenu({ inStudio }) {
  const { t, locale, setLocale } = useLocale();
  const themes = useThemeStore((s) => s.themes);
  const activeThemeId = useThemeStore((s) => s.activeThemeId);
  const setActiveThemeId = useThemeStore((s) => s.setActiveThemeId);
  const openPanel = usePanelsStore((s) => s.openPanel);

  const followMode = usePlaybackStore((s) => s.followPlayheadMode);
  const { setFollowPlayheadMode } = usePlaybackStore.getState();
  const { status: midi, inputs: midiInputs, touchedId, setEnabled: setMidi } = useMidiInputStore();
  const midiTarget = useInstrumentsStore((s) => pickMidiTarget(s.instruments, touchedId)?.name);
  const midiPlays = midiInputs.length > 0 && midiTarget && `${midiInputs.join(', ')} → ${midiTarget}`;
  const midiNote = midi === 'off' ? null : midi === 'on' ? midiPlays || t('midi.none') : t(`midi.${midi}`);

  const {
    status: outputStatus,
    devices: outputDevices,
    defaultLabel: defaultOutputLabel,
    selectedId: selectedOutputId,
    busy: outputBusy,
    error: outputError,
    selectDevice: selectOutputDevice,
    unlockAndRefresh: unlockOutputDevices,
  } = useAudioOutputStore();

  useEffect(() => {
    void useAudioOutputStore.getState().restore();
  }, []);

  const outputNote =
    outputStatus === 'blocked'
      ? t('output.blocked')
      : outputStatus === 'no-mic'
        ? t('output.noMic')
        : outputStatus === 'unsupported'
          ? t('output.unsupported')
          : outputError
            ? t('output.failed')
            : null;
  const outputDefaultOption = defaultOutputLabel
    ? t('output.defaultWithName', { name: defaultOutputLabel })
    : t('output.default');

  const groups = useMemo(() => THEME_CATEGORIES.filter((c) => c.id !== 'all').map((c) => ({
    id: c.id,
    label: locale === 'tr' ? c.labelTr : c.labelEn,
    items: themes.filter((theme) => (c.id === 'custom' ? !theme.builtIn : theme.builtIn && theme.category === c.id)),
  })).filter((g) => g.items.length > 0), [themes, locale]);

  const rows = [
    { id: 'theme-editor', icon: 'theme-editor', label: t('header.editTheme') },
    { id: 'audio-quality-settings', icon: 'settings', label: t('header.audio'), keys: 'F10' },
    { id: 'keybindings', icon: 'keybindings', label: t('header.shortcuts'), keys: 'F1' },
  ];

  return (
    <HeaderMenu className="app-header__icon" label={t('header.settings')} align="right" width={330}
      onOpen={() => void useAudioOutputStore.getState().refresh({ silent: true })}
      button={(open) => <BrandIcon name="settings" size={18} open={open} />}>
      {(close) => (
        <>
          <label className="header-menu__field">
            <span>{t('header.theme')}</span>
            <span className="header-menu__select">
              <select value={activeThemeId} onChange={(e) => setActiveThemeId(e.target.value)}>
                {groups.map((g) => (
                  <optgroup key={g.id} label={g.label}>
                    {g.items.map((theme) => <option key={theme.id} value={theme.id}>{theme.name}</option>)}
                  </optgroup>
                ))}
              </select>
              <ChevronDown size={14} aria-hidden="true" />
            </span>
          </label>
          <div className="header-menu__field">
            <span>{t('header.language')}</span>
            <span className="app-switch" role="group" aria-label={t('header.language')}>
              <button type="button" aria-pressed={locale === 'tr'} onClick={() => setLocale('tr')}>Türkçe</button>
              <button type="button" aria-pressed={locale === 'en'} onClick={() => setLocale('en')}>English</button>
            </span>
          </div>
          <div className="header-menu__field">
            <span>{t('output.label')}</span>
            {outputStatus === 'ready' ? (
              <span className="header-menu__select">
                <select
                  aria-label={t('output.label')}
                  value={selectedOutputId}
                  disabled={outputBusy}
                  onChange={(e) => void selectOutputDevice(e.target.value)}
                >
                  <option value="">{outputDefaultOption}</option>
                  {outputDevices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>{d.label}</option>
                  ))}
                </select>
                <ChevronDown size={14} aria-hidden="true" />
              </span>
            ) : outputStatus === 'unsupported' ? (
              <span className="header-menu__value">{t('output.default')}</span>
            ) : (
              <button
                type="button"
                className="header-menu__action"
                disabled={outputBusy}
                onClick={() => void unlockOutputDevices()}
              >
                {t('output.listDevices')}
              </button>
            )}
          </div>
          {outputNote && <p className="header-menu__note" role="status">{outputNote}</p>}
          {inStudio && (
            <>
              <div className="header-menu__field">
                <span>{t('dock.follow')}</span>
                <span className="app-switch" role="group" aria-label={t('dock.follow')}>
                  {['OFF', 'PAGE', 'CONTINUOUS'].map((mode) => (
                    <button key={mode} type="button" aria-pressed={followMode === mode} onClick={() => setFollowPlayheadMode(mode)}>{t(`follow.${mode}`)}</button>
                  ))}
                </span>
              </div>
              <div className="header-menu__field">
                <span>{t('dock.midi')}</span>
                <span className="app-switch" role="group" aria-label={t('dock.midi')}>
                  <button type="button" aria-pressed={midi !== 'on'} onClick={() => setMidi(false)}>{t('follow.OFF')}</button>
                  <button type="button" aria-pressed={midi === 'on'} onClick={() => setMidi(true)}>{t('header.on')}</button>
                </span>
              </div>
              {midiNote && <p className="header-menu__note" role="status">{midiNote}</p>}
            </>
          )}
          {inStudio && (
            <div className="header-menu__rows">
              {rows.map((row) => (
                <button key={row.id} type="button" className="header-menu__row" onClick={() => { openPanel(row.id); close(); }}>
                  <BrandIcon name={row.icon} size={18} />
                  <span>{row.label}</span>
                  {row.keys && <kbd>{row.keys}</kbd>}
                </button>
              ))}
              <button type="button" className="header-menu__row" onClick={() => { EventBus.emit('ui:toggle-audio-recording'); close(); }}>
                <Mic size={18} aria-hidden="true" />
                <span>{t('header.recording')}</span>
                <kbd>Ctrl+Alt+R</kbd>
              </button>
              <button type="button" className="header-menu__row" onClick={() => { EventBus.emit('ui:toggle-performance-overlay'); close(); }}>
                <BrandIcon name="sample-editor" size={18} />
                <span>{t('header.performance')}</span>
              </button>
            </div>
          )}
        </>
      )}
    </HeaderMenu>
  );
}
