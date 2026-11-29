import React, { useMemo, useState } from 'react';
import {
  Palette,
  Sliders,
  Copy,
  RotateCcw,
  Trash2,
  Download,
  Upload,
  Check,
  FileJson,
  Eye,
  EyeOff,
} from 'lucide-react';
import { useThemeStore, THEME_CATEGORIES } from '@/store/useThemeStore';
import { useLocale } from '@/store/useLocaleStore';
import './ThemeEditor.css';

const EFFECT_OPTIONS = [
  { value: 'none', tr: 'Sade Darkroom', en: 'Clean Darkroom' },
  { value: 'stars', tr: 'Yıldızlar', en: 'Starfield' },
  { value: 'sparkles', tr: 'Köz / Parıltı', en: 'Ember Sparks' },
  { value: 'snow', tr: 'Kırağı / Kar', en: 'Frost Drift' },
  { value: 'petals', tr: 'Yapraklar', en: 'Drifting Petals' },
  { value: 'fireflies', tr: 'Ateşböcekleri', en: 'Fireflies' },
  { value: 'bubbles', tr: 'Sonar Kabarcık', en: 'Sonar Bubbles' },
  { value: 'scanlines', tr: 'CRT Scanlines', en: 'CRT Scanlines' },
  { value: 'miami-grid', tr: 'Outrun Grid', en: 'Outrun Grid' },
  { value: 'matrix', tr: 'Kod Yağmuru', en: 'Code Rain' },
];

const COLOR_GROUPS = [
  {
    titleTr: 'Yüzey Katmanları',
    titleEn: 'Surface Layers',
    tokens: [
      { key: 'bg-primary', tr: 'Ana Zemin (Obsidian)', en: 'Primary Base' },
      { key: 'bg-secondary', tr: 'Panel / Deck', en: 'Panel / Deck' },
      { key: 'bg-tertiary', tr: 'Kontrol / Kart', en: 'Control / Surface' },
    ],
  },
  {
    titleTr: 'Sinyal Vurguları',
    titleEn: 'Signal Accents',
    tokens: [
      { key: 'accent-hot', tr: 'REC / Aktif (Hot)', en: 'REC / Active (Hot)' },
      { key: 'accent-warm', tr: 'Sıcak Vurgu (Warm)', en: 'Warm Accent' },
      { key: 'accent-cool', tr: 'Ana Vurgu (Cool)', en: 'Primary Accent (Cool)' },
      { key: 'accent-cold', tr: 'Derin Ton (Cold)', en: 'Cold Accent' },
    ],
  },
  {
    titleTr: 'Tipografi & Durum',
    titleEn: 'Typography & Semantic',
    tokens: [
      { key: 'text-primary', tr: 'Ana Metin', en: 'Primary Text' },
      { key: 'text-secondary', tr: 'İkincil Metin', en: 'Secondary Text' },
      { key: 'success', tr: 'Başarılı / CPU', en: 'Success / CPU' },
      { key: 'error', tr: 'Hata / Stop', en: 'Error / Stop' },
    ],
  },
];

const normalizeHex = (val, fallback = '#050507') =>
  typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim()) ? val.trim() : fallback;

const parsePx = (val, fallback) => {
  const num = parseFloat(val);
  return Number.isFinite(num) ? num : fallback;
};

const notify = async (message, type = 'success') => {
  try {
    const { apiClient } = await import('@/services/api.js');
    apiClient.showToast(message, type, 3000);
  } catch {
    console.log(`[ThemeEditor] ${type}: ${message}`);
  }
};

export const ThemeEditor = () => {
  const { locale } = useLocale();
  const isTr = locale === 'tr';

  const themes = useThemeStore(state => state.themes);
  const activeThemeId = useThemeStore(state => state.activeThemeId);
  const effectsEnabled = useThemeStore(state => state.effectsEnabled);
  const setActiveThemeId = useThemeStore(state => state.setActiveThemeId);
  const toggleEffects = useThemeStore(state => state.toggleEffects);
  const updateTheme = useThemeStore(state => state.updateTheme);
  const addTheme = useThemeStore(state => state.addTheme);
  const duplicateTheme = useThemeStore(state => state.duplicateTheme);
  const resetTheme = useThemeStore(state => state.resetTheme);
  const deleteTheme = useThemeStore(state => state.deleteTheme);

  const activeTheme = useMemo(
    () => themes.find(t => t.id === activeThemeId) || themes[0],
    [themes, activeThemeId]
  );

  const [activeTab, setActiveTab] = useState('gallery');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [importJson, setImportJson] = useState('');

  const filteredThemes = useMemo(() => {
    if (categoryFilter === 'all') return themes;
    if (categoryFilter === 'custom') return themes.filter(t => !t.builtIn);
    return themes.filter(t => t.category === categoryFilter);
  }, [themes, categoryFilter]);

  if (!activeTheme) return null;

  const z = activeTheme.zenith || {};
  const effect = activeTheme.effect || { type: 'none', opacity: 0.1, speed: 0.3 };
  const gridSize = parsePx(z['workspace-grid-size'], 48);
  const radiusMd = parsePx(z['radius-md'], 8);

  const handleZenithChange = (key, value) => {
    updateTheme(activeTheme.id, { zenith: { [key]: value } });
  };

  const handleRadiusChange = (md) => {
    updateTheme(activeTheme.id, {
      zenith: {
        'radius-sm': `${Math.max(2, md - 2)}px`,
        'radius-md': `${md}px`,
        'radius-lg': `${md + 2}px`,
        'radius-xl': `${md + 6}px`,
      },
    });
  };

  const handleDuplicate = (id) => {
    const created = duplicateTheme(id);
    if (created) {
      notify(isTr ? `"${created.name}" oluşturuldu.` : `Created "${created.name}".`);
      setActiveTab('customize');
    }
  };

  const handleExport = async () => {
    const payload = JSON.stringify(
      {
        name: activeTheme.name,
        descriptionTr: activeTheme.descriptionTr,
        descriptionEn: activeTheme.descriptionEn,
        effect: activeTheme.effect,
        zenith: activeTheme.zenith,
      },
      null,
      2
    );
    try {
      await navigator.clipboard.writeText(payload);
      notify(isTr ? 'Tema JSON panoya kopyalandı.' : 'Theme JSON copied to clipboard.');
    } catch {
      setImportJson(payload);
      notify(isTr ? 'JSON aşağıya yazıldı.' : 'JSON placed in editor below.', 'info');
    }
  };

  const handleImport = () => {
    try {
      const parsed = JSON.parse(importJson);
      if (!parsed || (!parsed.zenith && !parsed.colors)) throw new Error('Invalid');
      const created = addTheme({
        name: parsed.name ? `${parsed.name} (Import)` : 'Imported Theme',
        descriptionTr: parsed.descriptionTr || parsed.description,
        descriptionEn: parsed.descriptionEn || parsed.description,
        colors: parsed.colors || {},
        zenith: parsed.zenith || {},
        effect: parsed.effect,
      });
      setImportJson('');
      setActiveTab('gallery');
      notify(isTr ? `"${created.name}" eklendi.` : `Imported "${created.name}".`);
    } catch {
      notify(isTr ? 'Geçersiz JSON formatı.' : 'Invalid JSON format.', 'error');
    }
  };

  return (
    <div className="theme-editor">
      <div className="theme-editor__header">
        <div className="theme-editor__active-info">
          <div className="theme-editor__active-swatch" aria-hidden="true">
            <span style={{ background: z['bg-primary'] }} />
            <span style={{ background: z['bg-tertiary'] }} />
            <span style={{ background: z['accent-hot'] }} />
            <span style={{ background: z['accent-cool'] }} />
          </div>
          <div className="theme-editor__title-wrap">
            <div className="theme-editor__title">{activeTheme.name}</div>
            <div className="theme-editor__subtitle">
              <span className="theme-editor__code">{activeTheme.code || 'USR'}</span>
              <span>{themes.length} {isTr ? 'Tema' : 'Presets'}</span>
            </div>
          </div>
        </div>

        <div className="theme-editor__header-actions">
          <button
            type="button"
            className={`theme-editor__btn ${effectsEnabled ? 'theme-editor__btn--active' : ''}`}
            onClick={toggleEffects}
            title={isTr ? 'Atmosfer efektlerini aç/kapat' : 'Toggle atmospheric effects'}
          >
            {effectsEnabled ? <Eye size={12} /> : <EyeOff size={12} />}
            <span>{isTr ? 'FX' : 'FX'}</span>
          </button>
          <button
            type="button"
            className="theme-editor__btn"
            onClick={() => handleDuplicate(activeTheme.id)}
            title={isTr ? 'Temayı kopyala' : 'Duplicate theme'}
          >
            <Copy size={12} />
            <span>{isTr ? 'Kopyala' : 'Clone'}</span>
          </button>
          {activeTheme.builtIn ? (
            <button
              type="button"
              className="theme-editor__btn"
              onClick={() => {
                resetTheme(activeTheme.id);
                notify(isTr ? 'Varsayılana sıfırlandı.' : 'Reset to default.');
              }}
              title={isTr ? 'Varsayılana sıfırla' : 'Reset preset'}
            >
              <RotateCcw size={12} />
            </button>
          ) : (
            <button
              type="button"
              className="theme-editor__btn theme-editor__btn--danger"
              onClick={() => deleteTheme(activeTheme.id)}
              title={isTr ? 'Sil' : 'Delete'}
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>
      </div>

      <div className="theme-editor__tabs">
        <div className="theme-editor__tab-group">
          <button
            type="button"
            className={`theme-editor__tab ${activeTab === 'gallery' ? 'theme-editor__tab--active' : ''}`}
            onClick={() => setActiveTab('gallery')}
          >
            <Palette size={12} />
            <span>{isTr ? 'Temalar' : 'Presets'}</span>
          </button>
          <button
            type="button"
            className={`theme-editor__tab ${activeTab === 'customize' ? 'theme-editor__tab--active' : ''}`}
            onClick={() => setActiveTab('customize')}
          >
            <Sliders size={12} />
            <span>{isTr ? 'Özelleştir' : 'Tune'}</span>
          </button>
          <button
            type="button"
            className={`theme-editor__tab ${activeTab === 'json' ? 'theme-editor__tab--active' : ''}`}
            onClick={() => setActiveTab('json')}
          >
            <FileJson size={12} />
            <span>JSON</span>
          </button>
        </div>
      </div>

      <div className="theme-editor__body">
        {activeTab === 'gallery' && (
          <>
            <div className="theme-editor__filters">
              {THEME_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className={`theme-editor__filter-pill ${categoryFilter === cat.id ? 'theme-editor__filter-pill--active' : ''}`}
                  onClick={() => setCategoryFilter(cat.id)}
                >
                  {isTr ? cat.labelTr : cat.labelEn}
                </button>
              ))}
            </div>

            <div className="theme-editor__grid">
              {filteredThemes.map((theme) => {
                const tz = theme.zenith || {};
                const isActive = theme.id === activeTheme.id;
                const fxOpt = EFFECT_OPTIONS.find(o => o.value === (theme.effect?.type || 'none'));
                const fxLabel = fxOpt ? (isTr ? fxOpt.tr : fxOpt.en) : '';

                return (
                  <div
                    key={theme.id}
                    role="button"
                    tabIndex={0}
                    className={`theme-card ${isActive ? 'theme-card--active' : ''}`}
                    onClick={() => setActiveThemeId(theme.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveThemeId(theme.id);
                      }
                    }}
                  >
                    <div
                      className="theme-card__preview"
                      style={{
                        backgroundColor: tz['bg-primary'],
                        backgroundImage: `radial-gradient(circle at 80% 20%, ${tz['workspace-texture-accent']}, transparent 70%)`,
                      }}
                    >
                      <div className="theme-card__preview-top">
                        <div className="theme-card__leds">
                          <span className="theme-card__led" style={{ background: tz['accent-hot'] }} />
                          <span className="theme-card__led" style={{ background: tz['accent-warm'] }} />
                          <span className="theme-card__led" style={{ background: tz['accent-cool'] }} />
                          <span className="theme-card__led" style={{ background: tz['accent-cold'] }} />
                        </div>
                        <span className="theme-card__serial" style={{ color: tz['text-secondary'] }}>
                          {theme.code || 'USR'}
                        </span>
                      </div>
                      <div className="theme-card__surface-strip">
                        <span className="theme-card__surface-chip" style={{ background: tz['bg-primary'] }} />
                        <span className="theme-card__surface-chip" style={{ background: tz['bg-secondary'] }} />
                        <span className="theme-card__surface-chip" style={{ background: tz['bg-tertiary'] }} />
                      </div>
                    </div>

                    <div className="theme-card__info">
                      <div className="theme-card__header-row">
                        <span className="theme-card__name">{theme.name}</span>
                        {isActive && (
                          <span className="theme-card__active-tag">
                            <Check size={9} /> {isTr ? 'Aktif' : 'Active'}
                          </span>
                        )}
                      </div>
                      <div className="theme-card__desc">
                        {isTr ? theme.descriptionTr : theme.descriptionEn}
                      </div>
                      <div className="theme-card__footer">
                        <span className="theme-card__effect-tag">{fxLabel}</span>
                        <div className="theme-card__actions" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="theme-card__mini-btn"
                            title={isTr ? 'Kopyala' : 'Clone'}
                            onClick={() => handleDuplicate(theme.id)}
                          >
                            <Copy size={11} />
                          </button>
                          {!theme.builtIn && (
                            <button
                              type="button"
                              className="theme-card__mini-btn"
                              title={isTr ? 'Sil' : 'Delete'}
                              onClick={() => deleteTheme(theme.id)}
                            >
                              <Trash2 size={11} />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {activeTab === 'customize' && (
          <div className="theme-editor__sections">
            <div className="theme-editor__section">
              <div className="theme-editor__section-title">
                {isTr ? 'Tema Kimliği' : 'Preset Identity'}
              </div>
              <div className="theme-editor__field-row">
                <span className="theme-editor__color-label">{isTr ? 'Ad' : 'Name'}</span>
                <input
                  type="text"
                  className="theme-editor__text-input selectable"
                  style={{ width: '58%' }}
                  value={activeTheme.name}
                  onChange={(e) => updateTheme(activeTheme.id, { name: e.target.value })}
                />
              </div>
            </div>

            {COLOR_GROUPS.map((group) => (
              <div key={group.titleEn} className="theme-editor__section">
                <div className="theme-editor__section-title">
                  {isTr ? group.titleTr : group.titleEn}
                </div>
                <div className="theme-editor__token-grid">
                  {group.tokens.map((tok) => {
                    const hex = normalizeHex(z[tok.key]);
                    return (
                      <div key={tok.key} className="theme-editor__color-row">
                        <span className="theme-editor__color-label">
                          {isTr ? tok.tr : tok.en}
                        </span>
                        <div className="theme-editor__color-control">
                          <span className="theme-editor__hex">{hex}</span>
                          <input
                            type="color"
                            className="theme-editor__color-input"
                            value={hex}
                            onChange={(e) => handleZenithChange(tok.key, e.target.value)}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            <div className="theme-editor__section">
              <div className="theme-editor__section-title">
                {isTr ? 'Donanım Geometrisi & Atmosfer' : 'Hardware Geometry & Atmosphere'}
              </div>
              <div className="theme-editor__field-row">
                <span className="theme-editor__color-label">
                  {isTr ? 'Köşe Yarıçapı' : 'Corner Radius'}
                </span>
                <div className="theme-editor__slider-wrap">
                  <input
                    type="range"
                    min={2}
                    max={14}
                    step={1}
                    className="theme-editor__slider"
                    value={radiusMd}
                    onChange={(e) => handleRadiusChange(Number(e.target.value))}
                  />
                  <span className="theme-editor__slider-val">{radiusMd}px</span>
                </div>
              </div>

              <div className="theme-editor__field-row">
                <span className="theme-editor__color-label">
                  {isTr ? 'Izgara Ölçeği' : 'Grid Scale'}
                </span>
                <div className="theme-editor__slider-wrap">
                  <input
                    type="range"
                    min={16}
                    max={72}
                    step={4}
                    className="theme-editor__slider"
                    value={gridSize}
                    onChange={(e) => handleZenithChange('workspace-grid-size', `${e.target.value}px`)}
                  />
                  <span className="theme-editor__slider-val">{gridSize}px</span>
                </div>
              </div>

              <div className="theme-editor__field-row">
                <span className="theme-editor__color-label">
                  {isTr ? 'Atmosfer Efekti' : 'Ambient FX'}
                </span>
                <select
                  className="theme-editor__select"
                  value={effect.type || 'none'}
                  onChange={(e) => updateTheme(activeTheme.id, { effect: { type: e.target.value } })}
                >
                  {EFFECT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {isTr ? opt.tr : opt.en}
                    </option>
                  ))}
                </select>
              </div>

              {effect.type && effect.type !== 'none' && (
                <div className="theme-editor__field-row">
                  <span className="theme-editor__color-label">
                    {isTr ? 'Efekt Yoğunluğu' : 'FX Opacity'}
                  </span>
                  <div className="theme-editor__slider-wrap">
                    <input
                      type="range"
                      min={0.04}
                      max={0.3}
                      step={0.01}
                      className="theme-editor__slider"
                      value={effect.opacity ?? 0.1}
                      onChange={(e) =>
                        updateTheme(activeTheme.id, { effect: { opacity: Number(e.target.value) } })
                      }
                    />
                    <span className="theme-editor__slider-val">
                      {Math.round((effect.opacity ?? 0.1) * 100)}%
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'json' && (
          <div className="theme-editor__sections">
            <div className="theme-editor__section">
              <div className="theme-editor__section-title">
                {isTr ? 'Dışa Aktar' : 'Export Preset'}
              </div>
              <button type="button" className="theme-editor__primary-btn" onClick={handleExport}>
                <Download size={13} />
                <span>{isTr ? 'Tema JSON Kopyala' : 'Copy Theme JSON'}</span>
              </button>
            </div>

            <div className="theme-editor__section">
              <div className="theme-editor__section-title">
                {isTr ? 'JSON ile İçe Aktar' : 'Import JSON'}
              </div>
              <textarea
                className="theme-editor__json-area selectable"
                placeholder='{"name": "Nocturnal Custom", "zenith": { "bg-primary": "#050507" }}'
                value={importJson}
                onChange={(e) => setImportJson(e.target.value)}
              />
              <button type="button" className="theme-editor__primary-btn" onClick={handleImport}>
                <Upload size={13} />
                <span>{isTr ? 'İçe Aktar ve Uygula' : 'Import & Apply'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
