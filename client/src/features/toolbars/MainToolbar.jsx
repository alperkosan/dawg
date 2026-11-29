import React, { useState, useEffect } from 'react';
import { LayoutGrid, SlidersHorizontal, AudioLines, Music, Keyboard, Palette, Activity, Settings, Infinity, Layers, Newspaper, Sidebar, Wand2 } from 'lucide-react';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useThemeStore } from '@/store/useThemeStore';
import { useFileBrowserStore } from '@/store/useFileBrowserStore';
import { useLocale } from '@/store/useLocaleStore';
import { AudioContextService } from '@/lib/services/AudioContextService';

function MainToolbar() {
    const { t } = useLocale();
    const { panels, togglePanel, isCoProducerOpen, toggleCoProducer } = usePanelsStore();
    const { themes, activeThemeId, setActiveThemeId } = useThemeStore();
    const { isBrowserVisible, toggleBrowser } = useFileBrowserStore();
    const [performanceStats, setPerformanceStats] = useState({
        cpuUsage: 0,
        sampleRate: 48000,
        activeVoices: 0,
        latency: 0
    });

    const panelButtons = [
        { id: 'arrangement-v2', title: t('toolbar.arrangement'), icon: Layers },
        { id: 'channel-rack', title: t('toolbar.channelRack'), icon: AudioLines },
        { id: 'mixer', title: t('toolbar.mixer'), icon: SlidersHorizontal },
        { id: 'piano-roll', title: t('toolbar.pianoRoll'), icon: Music },
        { id: 'keybindings', title: t('toolbar.shortcuts'), icon: Keyboard },
        { id: 'media-panel', title: t('toolbar.mediaPanel'), icon: Newspaper },
    ];

    const settingsButtons = [
        { id: 'audio-quality-settings', title: t('toolbar.audioQuality'), icon: Settings }
    ];

    return (
        <nav className="main-toolbar">
            <div className="toolbar__group">
                <Palette size={15} className="text-[var(--zenith-accent-cool)]" />
                <select
                    value={activeThemeId}
                    onChange={(e) => setActiveThemeId(e.target.value)}
                    className="main-toolbar__theme-selector"
                >
                    {themes.map(theme => <option key={theme.id} value={theme.id}>{theme.name}</option>)}
                </select>
            </div>

            <div className="toolbar__group">
                <button
                    title={isBrowserVisible ? t('toolbar.hideLibrary') : t('toolbar.showLibrary')}
                    className={`main-toolbar__button ${isBrowserVisible ? 'main-toolbar__button--active' : ''}`}
                    onClick={toggleBrowser}
                    style={{ position: 'relative' }}
                >
                    <Sidebar size={16} />
                    {isBrowserVisible && (
                        <span style={{
                            position: 'absolute',
                            top: '3px',
                            right: '3px',
                            width: '5px',
                            height: '5px',
                            borderRadius: '50%',
                            backgroundColor: 'var(--zenith-accent-cool)',
                            boxShadow: '0 0 4px var(--zenith-accent-cool)'
                        }} />
                    )}
                </button>
                <button
                    title={isCoProducerOpen ? t('toolbar.hideCoProducer') : t('toolbar.showCoProducer')}
                    className={`main-toolbar__button ${isCoProducerOpen ? 'main-toolbar__button--active' : ''}`}
                    onClick={toggleCoProducer}
                    style={{ position: 'relative' }}
                >
                    <Wand2 size={16} style={isCoProducerOpen ? { color: 'var(--zenith-accent-warm)' } : undefined} />
                    {isCoProducerOpen && (
                        <span style={{
                            position: 'absolute',
                            top: '3px',
                            right: '3px',
                            width: '5px',
                            height: '5px',
                            borderRadius: '50%',
                            backgroundColor: 'var(--zenith-accent-warm)',
                            boxShadow: '0 0 4px var(--zenith-accent-warm)'
                        }} />
                    )}
                </button>
                {panelButtons.map(({ id, title, icon: Icon }) => {
                    const isActive = panels[id]?.isOpen && !panels[id]?.isMinimized;
                    const buttonClasses = `main-toolbar__button ${isActive ? 'main-toolbar__button--active' : ''}`;
                    return (
                        <button key={id} title={title} className={buttonClasses} onClick={() => togglePanel(id)}>
                            <Icon size={16} />
                        </button>
                    );
                })}
            </div>

            {/* Settings Buttons */}
            <div className="toolbar__group">
                {settingsButtons.map(({ id, title, icon: Icon }) => {
                    const isActive = panels[id]?.isOpen && !panels[id]?.isMinimized;
                    const buttonClasses = `main-toolbar__button ${isActive ? 'main-toolbar__button--active' : ''}`;
                    return (
                        <button key={id} title={title} className={buttonClasses} onClick={() => togglePanel(id)}>
                            <Icon size={16} />
                        </button>
                    );
                })}
            </div>
        </nav>
    );
}

export default MainToolbar;

