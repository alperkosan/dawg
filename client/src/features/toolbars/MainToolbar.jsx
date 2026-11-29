import React, { useMemo } from 'react';
import { SlidersHorizontal, AudioLines, Music, Keyboard, Palette, Settings, Layers, Newspaper, Sidebar, Wand2 } from 'lucide-react';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useThemeStore, THEME_CATEGORIES } from '@/store/useThemeStore';
import { useFileBrowserStore } from '@/store/useFileBrowserStore';
import { useLocale } from '@/store/useLocaleStore';

function MainToolbar() {
    const { t, locale } = useLocale();
    const { panels, togglePanel, isCoProducerOpen, toggleCoProducer } = usePanelsStore();
    const { themes, activeThemeId, setActiveThemeId } = useThemeStore();
    const { isBrowserVisible, toggleBrowser } = useFileBrowserStore();

    const groupedThemes = useMemo(() => {
        const categories = THEME_CATEGORIES.filter((c) => c.id !== 'all');
        return categories
            .map((cat) => ({
                id: cat.id,
                label: locale === 'tr' ? cat.labelTr : cat.labelEn,
                items: themes.filter((theme) =>
                    cat.id === 'custom' ? !theme.builtIn : theme.builtIn && theme.category === cat.id
                ),
            }))
            .filter((group) => group.items.length > 0);
    }, [themes, locale]);

    const isThemeEditorOpen = panels['theme-editor']?.isOpen && !panels['theme-editor']?.isMinimized;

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
            <div className="toolbar__group main-toolbar__theme-group">
                <button
                    type="button"
                    title={locale === 'tr' ? 'Tema Editörü' : 'Theme Editor'}
                    className={`main-toolbar__button ${isThemeEditorOpen ? 'main-toolbar__button--active' : ''}`}
                    onClick={() => togglePanel('theme-editor')}
                >
                    <Palette size={15} />
                </button>
                <select
                    aria-label={locale === 'tr' ? 'Tema Seçici' : 'Theme Selector'}
                    value={activeThemeId}
                    onChange={(e) => setActiveThemeId(e.target.value)}
                    className="main-toolbar__theme-selector"
                >
                    {groupedThemes.map((group) => (
                        <optgroup key={group.id} label={group.label}>
                            {group.items.map((theme) => (
                                <option key={theme.id} value={theme.id}>
                                    {theme.name}
                                </option>
                            ))}
                        </optgroup>
                    ))}
                </select>
            </div>

            <div className="toolbar__group">
                <button
                    title={isBrowserVisible ? t('toolbar.hideLibrary') : t('toolbar.showLibrary')}
                    className={`main-toolbar__button ${isBrowserVisible ? 'main-toolbar__button--active' : ''}`}
                    onClick={toggleBrowser}
                >
                    <Sidebar size={16} />
                </button>
                <button
                    title={isCoProducerOpen ? t('toolbar.hideCoProducer') : t('toolbar.showCoProducer')}
                    className={`main-toolbar__button ${isCoProducerOpen ? 'main-toolbar__button--active' : ''}`}
                    onClick={toggleCoProducer}
                >
                    <Wand2 size={16} style={isCoProducerOpen ? { color: 'var(--zenith-accent-warm)' } : undefined} />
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

