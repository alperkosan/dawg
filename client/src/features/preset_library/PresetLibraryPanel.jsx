/**
 * Preset Library Panel
 * Sounds the community shares: finding them, and what one has uploaded and downloaded
 */

import { memo, useEffect, useMemo, useState } from 'react';
import { Clock, Download, Search, Sparkles, Star, TrendingUp, User, X } from 'lucide-react';
import { useLocale } from '../../store/useLocaleStore';
import { usePanelsStore } from '../../store/usePanelsStore';
import PresetBrowser from './components/PresetBrowser';
import './PresetLibraryPanel.css';

const TABS = [['browse', <Search key="i" />], ['mine', <User key="i" />], ['downloads', <Download key="i" />]];
const ORDERS = [['newest', 'created_at', <Clock key="i" />], ['popular', 'downloads_count', <TrendingUp key="i" />], ['topRated', 'rating_avg', <Star key="i" />]];

const PresetLibraryPanel = memo(function PresetLibraryPanel() {
    const { t } = useLocale();
    const setPresetLibraryOpen = usePanelsStore(state => state.setPresetLibraryOpen);

    const [tab, setTab] = useState('browse');
    const [presetType, setPresetType] = useState('instrument');
    const [sortBy, setSortBy] = useState('created_at');
    const [searchQuery, setSearchQuery] = useState('');
    const [search, setSearch] = useState(''); // what the server is asked for, once the typing stops

    useEffect(() => {
        const timer = setTimeout(() => setSearch(searchQuery.trim()), searchQuery.trim() ? 350 : 0);
        return () => clearTimeout(timer);
    }, [searchQuery]);

    const filters = useMemo(() => ({ presetType, sortBy, search }), [presetType, sortBy, search]);

    return (
        <div className="preset-library-panel">
            <div className="preset-library-header">
                <div className="preset-library-title">
                    <Sparkles size={20} />
                    <h2>{t('presetLib.title')}</h2>
                </div>
                <button type="button" className="preset-library-close" onClick={() => setPresetLibraryOpen(false)} aria-label={t('presetLib.close')}>
                    <X size={20} />
                </button>
            </div>

            <div className="preset-library-tabs">
                {TABS.map(([id, icon]) => (
                    <button type="button" key={id} aria-pressed={tab === id} className={`preset-library-tab ${tab === id ? 'active' : ''}`}
                        onClick={() => { setTab(id); setSearchQuery(''); }}>
                        {icon}{t(`presetLib.${id}`)}
                    </button>
                ))}
            </div>

            <div className="preset-library-search">
                <Search size={18} />
                <input type="text" placeholder={t('presetLib.search')} aria-label={t('presetLib.search')} maxLength={100}
                    value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
            </div>

            <div className="preset-library-category-tabs">
                {[['instrument', 'presetLib.instruments'], ['effect', 'presetLib.effects']].map(([type, label]) => (
                    <button type="button" key={type} aria-pressed={presetType === type} className={`category-tab ${presetType === type ? 'active' : ''}`}
                        onClick={() => setPresetType(type)}>{t(label)}</button>
                ))}
            </div>

            {tab === 'browse' && (
                <div className="preset-library-quick-actions">
                    {ORDERS.map(([label, column, icon]) => (
                        <button type="button" key={column} aria-pressed={sortBy === column} className={`quick-action-btn ${sortBy === column ? 'active' : ''}`}
                            onClick={() => setSortBy(column)}>
                            {icon}{t(`presetLib.${label}`)}
                        </button>
                    ))}
                </div>
            )}

            <div className="preset-library-content">
                <PresetBrowser tab={tab} filters={filters} />
            </div>
        </div>
    );
});
export default PresetLibraryPanel;
