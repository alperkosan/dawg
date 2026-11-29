import React, { useMemo, useState } from 'react';
import { Keyboard, Search, X } from 'lucide-react';
import { keymap } from '@/config/keymapConfig';
import { useLocale } from '@/store/useLocaleStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import './KeybindingsPanel.css';

function KeybindingsPanel() {
  const { locale } = useLocale();
  const isTr = locale === 'tr';
  const togglePanel = usePanelsStore((s) => s.togglePanel);

  const [query, setQuery] = useState('');
  const [activeCat, setActiveCat] = useState('all');

  const categories = useMemo(() => Object.values(keymap), []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return categories
      .filter((cat) => activeCat === 'all' || cat.id === activeCat)
      .map((cat) => {
        const items = Object.entries(cat.bindings)
          .map(([id, binding]) => ({ id, ...binding }))
          .filter((b) => {
            if (!q) return true;
            return (
              b.name.toLowerCase().includes(q) ||
              (b.nameEn && b.nameEn.toLowerCase().includes(q)) ||
              b.default.toLowerCase().includes(q)
            );
          });
        return { ...cat, items };
      })
      .filter((cat) => cat.items.length > 0);
  }, [categories, activeCat, query]);

  const totalCount = useMemo(
    () => categories.reduce((sum, cat) => sum + Object.keys(cat.bindings).length, 0),
    [categories]
  );

  const renderKeyCombo = (combo) => {
    const groups = combo.split(' / ');
    return (
      <span className="kb-keys">
        {groups.map((group, gi) => (
          <React.Fragment key={gi}>
            {gi > 0 && <span className="kb-sep">/</span>}
            {group.split(' + ').map((part, pi) => (
              <React.Fragment key={pi}>
                {pi > 0 && <span className="kb-plus">+</span>}
                <kbd className="kb-key">{part}</kbd>
              </React.Fragment>
            ))}
          </React.Fragment>
        ))}
      </span>
    );
  };

  return (
    <div className="kb-panel">
      <div className="kb-header">
        <div className="kb-title-row">
          <div className="kb-title-left">
            <Keyboard size={15} className="kb-title-icon" />
            <h2 className="kb-title">
              {isTr ? 'Klavye Kısayolları' : 'Keyboard Shortcuts'}
            </h2>
            <span className="kb-count">{totalCount}</span>
          </div>
          <span className="kb-hint">
            {isTr ? 'F1 veya ? ile aç/kapat' : 'F1 or ? to toggle'}
          </span>
        </div>

        <div className="kb-search-box">
          <Search size={13} className="kb-search-icon" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isTr ? 'Kısayol veya tuş ara (çal, F9, kaydet…)' : 'Search shortcuts or keys (play, F9, save…)'}
            className="kb-search-input"
          />
          {query && (
            <button
              type="button"
              className="kb-search-clear"
              onClick={() => setQuery('')}
              aria-label={isTr ? 'Temizle' : 'Clear'}
            >
              <X size={12} />
            </button>
          )}
        </div>

        <div className="kb-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeCat === 'all'}
            className={`kb-tab ${activeCat === 'all' ? 'active' : ''}`}
            onClick={() => setActiveCat('all')}
          >
            {isTr ? 'Hepsi' : 'All'}
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={activeCat === cat.id}
              className={`kb-tab ${activeCat === cat.id ? 'active' : ''}`}
              onClick={() => setActiveCat(cat.id)}
            >
              {isTr ? cat.name : cat.nameEn}
            </button>
          ))}
        </div>
      </div>

      <div className="kb-body">
        {filtered.length === 0 ? (
          <div className="kb-empty">
            {isTr ? 'Eşleşen kısayol bulunamadı.' : 'No matching shortcuts found.'}
          </div>
        ) : (
          filtered.map((category) => (
            <section key={category.id} className="kb-section">
              <h3 className="kb-section-title">
                {isTr ? category.name : category.nameEn}
              </h3>
              <ul className="kb-list">
                {category.items.map((binding) => (
                  <li key={binding.id} className="kb-row">
                    <div className="kb-row-label">
                      <span>{isTr ? binding.name : binding.nameEn}</span>
                      {binding.panelId && binding.panelId !== 'keybindings' && (
                        <button
                          type="button"
                          className="kb-run-btn"
                          onClick={() => togglePanel(binding.panelId)}
                          title={isTr ? 'Pencereyi aç/kapat' : 'Toggle panel'}
                        >
                          {isTr ? 'Aç' : 'Open'}
                        </button>
                      )}
                    </div>
                    {renderKeyCombo(binding.default)}
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </div>
  );
}

export default KeybindingsPanel;
