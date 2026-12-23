import React, { useMemo } from 'react';
import { ChevronDown } from 'lucide-react';
import HeaderMenu from './HeaderMenu';
import { BrandIcon } from '@/components/icons/BrandIcons';
import { useThemeStore, THEME_CATEGORIES } from '@/store/useThemeStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { pickMidiTarget, useMidiInputStore } from '@/store/useMidiInputStore';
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
  const typing = usePlaybackStore((s) => s.keyboardPianoMode);
  const { setFollowPlayheadMode, setKeyboardPianoMode } = usePlaybackStore.getState();
  const { status: midi, inputs: midiInputs, touchedId, setEnabled: setMidi } = useMidiInputStore();
  const midiTarget = useInstrumentsStore((s) => pickMidiTarget(s.instruments, touchedId)?.name);
  const midiPlays = midiInputs.length > 0 && midiTarget && `${midiInputs.join(', ')} → ${midiTarget}`;
  const midiNote = midi === 'off' ? null : midi === 'on' ? midiPlays || t('midi.none') : t(`midi.${midi}`);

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
                <span>{t('dock.typing')}</span>
                <span className="app-switch" role="group" aria-label={t('dock.typing')}>
                  <button type="button" aria-pressed={!typing} onClick={() => setKeyboardPianoMode(false)}>{t('follow.OFF')}</button>
                  <button type="button" aria-pressed={typing} onClick={() => setKeyboardPianoMode(true)}>{t('header.on')}</button>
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
