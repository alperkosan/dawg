/**
 * PLUGIN CONTAINER V2.0
 *
 * Universal plugin wrapper with integrated preset management and parameter batching
 *
 * v2.0 Changes from v1:
 * ✅ Integrated with PresetManager v2.0 (unified preset system)
 * ✅ Integrated with ParameterBatcher (efficient parameter updates)
 * ✅ Category-based theming (automatic color from plugin type)
 * ✅ Undo/Redo support
 * ✅ Preset search & tags
 * ✅ Import/Export presets
 * ✅ Performance monitoring
 * ✅ Keyboard shortcuts
 * ✅ Accessibility improvements
 *
 * Features:
 * - Header with bypass, preset selector, A/B comparison
 * - Factory + User presets with advanced management
 * - Parameter batching for smooth UI updates
 * - Category-based color theming
 * - Undo/Redo with Cmd+Z/Cmd+Shift+Z
 * - Preset import/export
 * - Search & tag filtering
 * - Performance stats overlay (dev mode)
 *
 * Usage:
 *   <PluginContainerV2
 *     trackId={trackId}
 *     effect={effect}
 *     definition={pluginDefinition}
 *     category="dynamics-forge"
 *   >
 *     <YourPluginUI />
 *   </PluginContainerV2>
 */

import React, { useState, useRef, useEffect, useCallback, useMemo, Suspense } from 'react';
import ReactDOM from 'react-dom';
import { getEffectIconSrc } from '@/config/brandAssets';
import { CURSORS } from '@/lib/ui/cursorSystem';
import './PluginContainerV2.css';
import {
  Power,
  ChevronDown,
  Save,
  Trash2,
  GitCompareArrows,
  Undo2,
  Redo2,
  RotateCcw,
  Download,
  Upload,
  Search,
  Tag,
  Info,
  Sparkles
} from 'lucide-react';
import {
  DAWG_BRAND,
  PluginColorPalette,
  PluginAnimations,
  PluginTypography,
  PluginSpacingHeader,
  getCategoryColors,
  getPluginCategory,
  getPluginBrand,
  normalizeCategoryId
} from '../PluginDesignSystem';
import { TexturePack, DepthEffects } from '../PluginTexturePack';
import { useMixerStore } from '@/store/useMixerStore';
import { PresetManager } from '@/services/PresetManager';
import { useParameterBatcher } from '@/services/ParameterBatcher';
import ConfirmationModal from '@/components/common/ConfirmationModal';

/**
 * PRESET MENU V2.0 (Enhanced with search, tags, import/export)
 */
const PresetMenuV2 = ({
  isOpen,
  onClose,
  anchorEl,
  presetManager,
  onSelect,
  onDelete,
  onImport,
  onExport,
  categoryColors,
  onManagePresets
}) => {
  const menuRef = useRef(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTags, setSelectedTags] = useState([]);
  const [showStats, setShowStats] = useState(false);
  const [confirmationModal, setConfirmationModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    confirmText: 'Confirm',
    cancelText: 'Cancel',
    variant: 'default',
    onConfirm: null,
  });

  // Position menu with viewport boundary checks
  useEffect(() => {
    if (isOpen && anchorEl) {
      const updatePosition = () => {
        const rect = anchorEl.getBoundingClientRect();
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;

        // Use actual menu dimensions if available, otherwise use estimates
        const menuWidth = menuRef.current?.offsetWidth || 320; // Default minWidth
        const menuHeight = menuRef.current?.offsetHeight || Math.min(400, viewportHeight * 0.6); // Estimated height

        // Calculate initial position
        let left = rect.left;
        let top = rect.bottom + 5;

        // ✅ FIX: Check right boundary (prevent overflow on right side)
        if (left + menuWidth > viewportWidth) {
          // Try to align to right edge of viewport
          left = Math.max(10, viewportWidth - menuWidth - 10);
        }

        // ✅ FIX: Check left boundary (prevent overflow on left side)
        if (left < 10) {
          left = 10;
        }

        // ✅ FIX: Check bottom boundary (prevent overflow on bottom)
        if (top + menuHeight > viewportHeight) {
          // Try to open above the button instead
          const spaceAbove = rect.top;
          const spaceBelow = viewportHeight - rect.bottom;

          if (spaceAbove > spaceBelow && spaceAbove > menuHeight) {
            // Open above
            top = rect.top - menuHeight - 5;
          } else {
            // Constrain to viewport height
            top = Math.max(10, viewportHeight - menuHeight - 10);
          }
        }

        // ✅ FIX: Check top boundary (prevent overflow on top)
        if (top < 10) {
          top = 10;
        }

        setPosition({ top, left });
      };

      // Initial position calculation
      updatePosition();

      // ✅ FIX: Recalculate after menu is rendered (to get actual dimensions)
      const timeoutId = setTimeout(updatePosition, 0);

      return () => clearTimeout(timeoutId);
    }
  }, [isOpen, anchorEl]);

  // Click outside to close
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        onClose();
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, onClose]);

  // Get filtered presets
  const filteredPresets = useMemo(() => {
    if (!presetManager) return { factory: [], user: [] };

    const filters = {
      searchQuery,
      tags: selectedTags,
      category: null,
    };

    return presetManager.searchPresets(searchQuery, filters);
  }, [presetManager, searchQuery, selectedTags]);

  // Get all tags
  const allTags = useMemo(() => {
    if (!presetManager) return [];
    return presetManager.getAllTags();
  }, [presetManager]);

  // Toggle tag filter
  const toggleTag = (tag) => {
    setSelectedTags(prev =>
      prev.includes(tag)
        ? prev.filter(t => t !== tag)
        : [...prev, tag]
    );
  };

  if (!isOpen) return null;

  return ReactDOM.createPortal(
    <div
      ref={menuRef}
      className="preset-menu-v2"
      style={{
        position: 'fixed',
        top: position.top,
        left: position.left,
        zIndex: 9999,
        background: 'rgba(var(--zenith-bg-primary-rgb), 0.97)',
        border: `1px solid ${categoryColors.primary}45`,
        maxHeight: '60vh',
        maxWidth: '400px',
        width: '380px',
        overflowY: 'auto',
        overflowX: 'hidden',
        borderRadius: 'var(--zenith-radius-lg)',
        boxShadow: `var(--zenith-shadow-xl), 0 0 0 1px var(--zenith-border-subtle)`,
        minWidth: '320px'
      }}
    >
      {/* Search */}
      <div className="preset-menu-v2__search">
        <Search size={14} style={{ color: categoryColors.primary }} />
        <input
          type="text"
          placeholder="Search presets..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          style={{ borderColor: `${categoryColors.primary}40` }}
        />
      </div>

      {/* Tags */}
      {allTags.length > 0 && (
        <div className="preset-menu-v2__tags">
          {allTags.map(tag => (
            <button
              key={tag}
              onClick={() => toggleTag(tag)}
              className={`preset-tag ${selectedTags.includes(tag) ? 'preset-tag--active' : ''}`}
              style={{
                background: selectedTags.includes(tag)
                  ? categoryColors.primary
                  : 'transparent',
                borderColor: categoryColors.primary,
              }}
            >
              <Tag size={10} />
              {tag}
            </button>
          ))}
        </div>
      )}

      {/* Factory Presets */}
      {filteredPresets.factory.length > 0 && (
        <>
          <h4
            className="preset-menu-v2__category"
            style={{ color: categoryColors.primary }}
          >
            Factory Presets
          </h4>
          {filteredPresets.factory.map(preset => (
            <button
              key={preset.id}
              onClick={() => onSelect(preset)}
              className="preset-menu-v2__item"
              style={{ borderLeftColor: categoryColors.primary }}
            >
              <div className="preset-menu-v2__item-name">{preset.name}</div>
              {preset.description && (
                <div className="preset-menu-v2__item-desc">{preset.description}</div>
              )}
              {preset.tags && preset.tags.length > 0 && (
                <div className="preset-menu-v2__item-tags">
                  {preset.tags.map(tag => (
                    <span key={tag} className="preset-tag-mini">#{tag}</span>
                  ))}
                </div>
              )}
            </button>
          ))}
        </>
      )}

      {/* User Presets */}
      {filteredPresets.user.length > 0 && (
        <>
          <h4
            className="preset-menu-v2__category"
            style={{ color: categoryColors.primary }}
          >
            User Presets
          </h4>
          {filteredPresets.user.map(preset => (
            <div
              key={preset.id}
              className="preset-menu-v2__user-item"
            >
              <button
                onClick={() => onSelect(preset)}
                className="preset-menu-v2__item"
                style={{ borderLeftColor: categoryColors.secondary }}
              >
                <div className="preset-menu-v2__item-name">{preset.name}</div>
                {preset.description && (
                  <div className="preset-menu-v2__item-desc">{preset.description}</div>
                )}
                {preset.tags && preset.tags.length > 0 && (
                  <div className="preset-menu-v2__item-tags">
                    {preset.tags.map(tag => (
                      <span key={tag} className="preset-tag-mini">#{tag}</span>
                    ))}
                  </div>
                )}
              </button>
              <div className="preset-menu-v2__actions">
                <button
                  onClick={() => onExport(preset.id)}
                  className="preset-action-mini"
                  title="Export preset"
                >
                  <Download size={12} />
                </button>
                <button
                  onClick={() => onDelete(preset.id)}
                  className="preset-action-mini preset-action-mini--danger"
                  title="Delete preset"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          ))}
        </>
      )}

      {/* Actions */}
      <div className="preset-menu-v2__footer">
        <button
          onClick={onImport}
          className="preset-menu-v2__footer-btn"
          style={{ borderColor: categoryColors.primary }}
        >
          <Upload size={14} />
          Import
        </button>
        <button
          onClick={() => setShowStats(!showStats)}
          className="preset-menu-v2__footer-btn"
          style={{ borderColor: categoryColors.primary }}
        >
          <Info size={14} />
          Stats
        </button>
        <button
          onClick={() => {
            onClose();
            if (onManagePresets) {
              onManagePresets();
            }
          }}
          className="preset-menu-v2__footer-btn preset-menu-v2__footer-btn--primary"
          style={{
            borderColor: categoryColors.primary,
            background: `${categoryColors.primary}20`
          }}
        >
          <Sparkles size={14} />
          Manage Presets
        </button>
      </div>

      {/* Stats (if enabled) */}
      {showStats && presetManager && (
        <div className="preset-menu-v2__stats">
          <div>Factory: {presetManager.getFactoryPresets().length}</div>
          <div>User: {presetManager.getUserPresets().length}</div>
          <div>Tags: {allTags.length}</div>
        </div>
      )}
    </div>,
    document.body
  );
};

/**
 * Crisp SVG DAWG Audio Emblem Mark
 */
const DawgAudioMark = ({ color }) => (
  <svg
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className="dawg-brand-emblem"
    aria-hidden="true"
  >
    <rect
      x="1"
      y="1"
      width="22"
      height="22"
      rx="6"
      fill="rgba(7, 10, 17, 0.9)"
      stroke={color}
      strokeOpacity="0.45"
      strokeWidth="1.2"
    />
    <path
      d="M5 14.5V9.5M8 16.5V7.5M11 18.5V5.5M14 15.5V8.5M17 17V7M19.5 13.5V10.5"
      stroke={color}
      strokeWidth="1.75"
      strokeLinecap="round"
    />
  </svg>
);

/**
 * PLUGIN CONTAINER V3.0 — DAWG AUDIO STUDIO CHASSIS
 */
const PluginContainerV2 = ({
  trackId,
  effect,
  definition,
  children,
  category: categoryProp,
  showPerformanceStats = false,
}) => {
  const { type: pluginType, presets: factoryPresets = [], defaultSettings } = definition;
  const { handleMixerEffectChange } = useMixerStore.getState();

  // Brand identity & canonical category
  const brand = useMemo(() => getPluginBrand(pluginType), [pluginType]);
  const category = normalizeCategoryId(categoryProp || brand.category || getPluginCategory(pluginType));
  const categoryColors = useMemo(() => getCategoryColors(category), [category]);
  const [abSlot, setAbSlot] = useState('A');

  // Preset Manager
  const presetManagerRef = useRef(null);
  if (!presetManagerRef.current) {
    presetManagerRef.current = new PresetManager(
      pluginType,
      category,
      factoryPresets
    );
  }
  const presetManager = presetManagerRef.current;

  // Parameter Batcher (for effect node)
  const { setParam, setParams, flush } = useParameterBatcher(effect.node);

  // UI State
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [activePresetName, setActivePresetName] = useState('Custom');
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [showPresetBrowser, setShowPresetBrowser] = useState(false);
  const buttonRef = useRef(null);


  // Update undo/redo state
  useEffect(() => {
    setCanUndo(presetManager.canUndo());
    setCanRedo(presetManager.canRedo());
  }, [effect.settings]);

  // ✅ FIX: Restore preset when effect has presetId (from deserialized project)
  useEffect(() => {
    if (effect.presetId) {
      try {
        const preset = presetManager.findPreset(effect.presetId);
        if (preset) {
          // Restore preset state in preset manager
          // Mark preset as loaded but use the restored settings (not preset's original settings)
          // This handles cases where user modified the preset before saving
          presetManager.currentPreset = preset;
          presetManager.currentSettings = { ...effect.settings }; // Use restored settings
          console.log(`✅ [PluginContainerV2] Restored preset: ${preset.name} (${effect.presetId})`);
        } else {
          console.warn(`⚠️ [PluginContainerV2] Preset not found: ${effect.presetId}, clearing preset info`);
          // Preset not found, clear preset info
          handleMixerEffectChange(trackId, effect.id, effect.settings, null, { clearPreset: true });
        }
      } catch (error) {
        console.error(`❌ [PluginContainerV2] Failed to restore preset ${effect.presetId}:`, error);
      }
    } else {
      // No presetId, clear preset state
      presetManager.currentPreset = null;
      presetManager.currentSettings = null;
    }
  }, [effect.presetId]); // Only run when presetId changes (on mount/restore)

  // Detect active preset
  useEffect(() => {
    const currentPreset = presetManager.getCurrentPreset();
    setActivePresetName(currentPreset ? currentPreset.name : 'Custom');
  }, [effect.settings, effect.presetId]);

  /**
   * PRESET HANDLERS
   */

  // Load preset
  const handlePresetSelect = useCallback((preset) => {
    console.log('🎯 [PluginContainerV2] Loading preset:', preset.name, preset.settings);
    presetManager.loadPreset(preset.id, (settings) => {
      console.log('✅ [PluginContainerV2] Applying settings:', settings);
      // ✅ FIX: Save preset info along with settings
      handleMixerEffectChange(trackId, effect.id, settings, null, {
        presetId: preset.id,
        presetName: preset.name
      });
    });
    setIsMenuOpen(false);
  }, [trackId, effect.id]);

  // Delete preset
  const [deleteConfirmation, setDeleteConfirmation] = useState({
    isOpen: false,
    presetId: null,
    presetName: '',
  });

  const handleDelete = useCallback((presetId) => {
    const preset = presetManager.getUserPresets().find(p => p.id === presetId);
    if (!preset) return;

    setDeleteConfirmation({
      isOpen: true,
      presetId,
      presetName: preset.name,
    });
  }, [presetManager]);

  const confirmDelete = useCallback(() => {
    if (deleteConfirmation.presetId) {
      presetManager.deletePreset(deleteConfirmation.presetId);
      setDeleteConfirmation({ isOpen: false, presetId: null, presetName: '' });
    }
  }, [deleteConfirmation.presetId, presetManager]);

  // Export preset
  const handleExport = useCallback((presetId) => {
    const json = presetManager.exportPreset(presetId);
    if (!json) return;

    // Download as file
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${pluginType}_preset_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [pluginType]);

  // Import preset
  const handleImport = useCallback(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;

      const text = await file.text();
      const imported = await presetManager.importPreset(text);

      const { apiClient } = await import('@/services/api.js');
      if (imported) {
        apiClient.showToast(`Preset "${imported.name}" imported successfully!`, 'success', 3000);
      } else {
        apiClient.showToast('Failed to import preset. Check console for errors.', 'error', 5000);
      }
    };
    input.click();
  }, []);

  /**
   * A/B COMPARISON (intuitive single-click switching)
   */
  const handleSelectABSlot = useCallback((targetSlot) => {
    const currentSlot = presetManager.getCurrentABSlot() || abSlot;
    if (currentSlot === targetSlot) {
      presetManager.snapshotState(targetSlot, effect.settings);
      return;
    }
    // Snapshot current slot before switching so edits aren't lost
    presetManager.snapshotState(currentSlot, effect.settings);
    const hasTarget = presetManager.recallState(targetSlot, (settings) => {
      handleMixerEffectChange(trackId, effect.id, settings);
    });
    if (!hasTarget) {
      // First time switching to B: seed B with current settings
      presetManager.snapshotState(targetSlot, effect.settings);
    }
    setAbSlot(targetSlot);
  }, [abSlot, effect.id, effect.settings, handleMixerEffectChange, presetManager, trackId]);

  const handleCopyAtoB = useCallback(() => {
    const currentSlot = presetManager.getCurrentABSlot() || abSlot;
    const otherSlot = currentSlot === 'A' ? 'B' : 'A';
    presetManager.snapshotState(currentSlot, effect.settings);
    presetManager.snapshotState(otherSlot, effect.settings);
  }, [abSlot, effect.settings, presetManager]);

  /**
   * RESET TO DEFAULT SETTINGS
   */
  const handleResetDefault = useCallback(() => {
    if (!defaultSettings) return;
    handleMixerEffectChange(trackId, effect.id, { ...defaultSettings }, null, { clearPreset: true });
    setActivePresetName('Init');
  }, [defaultSettings, effect.id, handleMixerEffectChange, trackId]);

  /**
   * UNDO/REDO (scoped to plugin container so global DAW Ctrl+Z is never hijacked)
   */
  const handleUndo = useCallback(() => {
    presetManager.undo((settings) => {
      handleMixerEffectChange(trackId, effect.id, settings);
    });
  }, [trackId, effect.id, handleMixerEffectChange, presetManager]);

  const handleRedo = useCallback(() => {
    presetManager.redo((settings) => {
      handleMixerEffectChange(trackId, effect.id, settings);
    });
  }, [trackId, effect.id, handleMixerEffectChange, presetManager]);

  const handleContainerKeyDown = useCallback((e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      if (e.shiftKey && canRedo) {
        e.preventDefault();
        e.stopPropagation();
        handleRedo();
      } else if (!e.shiftKey && canUndo) {
        e.preventDefault();
        e.stopPropagation();
        handleUndo();
      }
    }
  }, [canRedo, canUndo, handleRedo, handleUndo]);

  /**
   * BYPASS
   */
  const handleBypass = useCallback((e) => {
    e.stopPropagation();
    handleMixerEffectChange(trackId, effect.id, 'bypass', !effect.bypass);
  }, [trackId, effect.id, effect.bypass, handleMixerEffectChange]);

  /**
   * STYLES
   */
  const containerStyle = {
    background: PluginColorPalette.backgrounds.primary,
    borderRadius: 'var(--zenith-radius-lg)',
    border: `1px solid ${effect.bypass ? 'var(--zenith-border-medium)' : `${categoryColors.primary}42`}`,
    boxShadow: effect.bypass
      ? 'var(--zenith-shadow-lg)'
      : `var(--zenith-shadow-xl), 0 0 0 1px ${categoryColors.primary}18`,
    overflow: 'hidden',
    transition: `border-color ${PluginAnimations.normal}, opacity ${PluginAnimations.normal}`,
    opacity: effect.bypass ? 0.72 : 1,
    display: 'flex',
    flexDirection: 'column',
    width: '100%',
    height: '100%',
    position: 'relative',
    outline: 'none',
    color: 'var(--zenith-text-primary)',
    fontFamily: 'var(--zenith-font-primary)',
  };

  const headerStyle = {
    background: 'linear-gradient(180deg, var(--zenith-bg-tertiary) 0%, var(--zenith-bg-secondary) 100%)',
    borderBottom: '1px solid var(--zenith-border-medium)',
    padding: PluginSpacingHeader.padding,
    height: '58px',
    flexShrink: 0,
  };

  return (
    <div
      className="dawg-plugin-chassis"
      style={containerStyle}
      tabIndex={-1}
      onKeyDown={handleContainerKeyDown}
    >
      {/* Top Series Accent Rim */}
      <div
        className="dawg-plugin-rim"
        style={{
          height: '2px',
          width: '100%',
          background: effect.bypass
            ? 'rgba(100, 116, 139, 0.35)'
            : `linear-gradient(90deg, ${categoryColors.primary} 0%, ${categoryColors.secondary} 50%, ${categoryColors.primary}30 100%)`,
          flexShrink: 0,
        }}
      />

      {/* BRANDED HARDWARE HEADER */}
      <div style={headerStyle} className="plugin-header__controls">
        {/* Left: Power LED + DAWG Mark + Boutique Nameplate */}
        <div className="plugin-header__title-section">
          <button
            onClick={handleBypass}
            className="plugin-bypass-button"
            data-active={!effect.bypass}
            title={effect.bypass ? 'Bypassed (click to activate)' : 'Active (click to bypass)'}
            style={{
              background: !effect.bypass ? `${categoryColors.primary}22` : 'rgba(255,255,255,0.03)',
              borderColor: !effect.bypass ? `${categoryColors.primary}90` : 'rgba(255,255,255,0.14)',
              color: !effect.bypass ? categoryColors.primary : 'rgba(148, 163, 184, 0.55)',
              boxShadow: !effect.bypass ? `0 0 12px ${categoryColors.primary}30, inset 0 0 8px ${categoryColors.primary}20` : 'none',
            }}
          >
            <Power size={14} />
          </button>

          <img
            src={getEffectIconSrc(effect.type)}
            alt={brand.brandName}
            width={32}
            height={32}
            style={{
              width: 32,
              height: 32,
              borderRadius: 7,
              objectFit: 'cover',
              flexShrink: 0,
              border: `1px solid ${effect.bypass ? 'rgba(148,163,184,0.28)' : `${categoryColors.primary}85`}`,
              boxShadow: effect.bypass ? 'none' : `0 0 12px ${categoryColors.primary}35`,
              opacity: effect.bypass ? 0.5 : 1,
              transition: 'all 0.15s ease',
            }}
          />

          <DawgAudioMark color={effect.bypass ? '#64748b' : categoryColors.primary} />

          <div className="dawg-plugin-identity">
            <div className="dawg-plugin-identity__row">
              <h1 className="dawg-plugin-identity__name" style={{ color: 'var(--zenith-text-primary)' }}>
                {brand.brandName}
              </h1>
              <span
                className="dawg-plugin-identity__code"
                style={{
                  color: categoryColors.secondary,
                  background: `${categoryColors.primary}18`,
                  borderColor: `${categoryColors.primary}40`,
                }}
              >
                {brand.modelCode}
              </span>
            </div>
            <div className="dawg-plugin-identity__sub">
              <span className="dawg-plugin-identity__maker" style={{ color: categoryColors.primary }}>
                {DAWG_BRAND.company}
              </span>
              <span className="dawg-plugin-identity__sep">•</span>
              <span className="dawg-plugin-identity__tagline">{brand.tagline}</span>
            </div>
          </div>
        </div>

        {/* Right: Precision Toolbar */}
        <div className="preset-actions">
          <button
            onClick={handleUndo}
            disabled={!canUndo}
            className="preset-action-btn"
            title="Undo (Ctrl+Z)"
            style={{ opacity: canUndo ? 1 : 0.3, color: 'var(--zenith-text-secondary)' }}
          >
            <Undo2 size={14} />
          </button>
          <button
            onClick={handleRedo}
            disabled={!canRedo}
            className="preset-action-btn"
            title="Redo (Ctrl+Shift+Z)"
            style={{ opacity: canRedo ? 1 : 0.3, color: 'var(--zenith-text-secondary)' }}
          >
            <Redo2 size={14} />
          </button>

          <div className="dawg-toolbar-divider" />

          {/* Preset Selector */}
          <div className="preset-manager__selector">
            <button
              ref={buttonRef}
              onClick={(e) => {
                e.stopPropagation();
                setIsMenuOpen((prev) => !prev);
              }}
              className={`preset-button ${isMenuOpen ? 'preset-button--open' : ''}`}
              style={{
                borderColor: isMenuOpen ? categoryColors.primary : `${categoryColors.primary}45`,
                background: 'rgba(var(--zenith-bg-primary-rgb), 0.78)',
              }}
            >
              <span
                className="preset-button__dot"
                style={{ backgroundColor: categoryColors.primary }}
              />
              <span className="preset-button__name">{activePresetName}</span>
              <ChevronDown size={14} className="preset-button__chevron" />
            </button>

            <PresetMenuV2
              isOpen={isMenuOpen}
              onClose={() => setIsMenuOpen(false)}
              anchorEl={buttonRef.current}
              presetManager={presetManager}
              onSelect={handlePresetSelect}
              onDelete={handleDelete}
              onImport={handleImport}
              onExport={handleExport}
              categoryColors={categoryColors}
              onManagePresets={() => setShowPresetBrowser(true)}
            />
          </div>

          {/* A/B Single-Click Toggle */}
          <div className="ab-toggle">
            {['A', 'B'].map((slot) => {
              const isActive = (presetManager.getCurrentABSlot() || abSlot) === slot;
              return (
                <button
                  key={slot}
                  onClick={() => handleSelectABSlot(slot)}
                  className={`ab-button ${isActive ? 'ab-button--active' : ''}`}
                  title={`Compare Slot ${slot}`}
                  style={{
                    background: isActive ? categoryColors.primary : 'transparent',
                    color: isActive ? 'var(--zenith-bg-primary)' : 'var(--zenith-text-secondary)',
                    borderColor: isActive ? categoryColors.primary : 'transparent',
                  }}
                >
                  {slot}
                </button>
              );
            })}
          </div>

          <button
            onClick={handleCopyAtoB}
            className="preset-action-btn"
            title="Copy active slot to other A/B slot"
            style={{ color: 'var(--zenith-text-secondary)' }}
          >
            <GitCompareArrows size={14} />
          </button>

          {defaultSettings && (
            <button
              onClick={handleResetDefault}
              className="preset-action-btn"
              title="Reset to default (Init)"
              style={{ color: 'var(--zenith-text-secondary)' }}
            >
              <RotateCcw size={13} />
            </button>
          )}
        </div>
      </div>

      {/* BODY */}
      <div className="plugin-body" style={{ flex: 1, overflow: 'auto', position: 'relative' }}>
        {children}

        {/* Preset Browser Overlay */}
        {showPresetBrowser && (
          <div
            className="plugin-preset-browser-overlay"
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onMouseUp={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: 'rgba(var(--zenith-bg-primary-rgb), 0.98)',
              zIndex: 100,
              padding: '12px',
              overflowY: 'auto'
            }}
          >
            <button
              onClick={() => setShowPresetBrowser(false)}
              style={{
                position: 'absolute',
                top: '8px',
                right: '8px',
                background: 'var(--zenith-overlay-medium)',
                border: '1px solid var(--zenith-border-strong)',
                borderRadius: 'var(--zenith-radius-sm)',
                padding: '6px 10px',
                cursor: CURSORS.pointer,
                color: 'var(--zenith-text-primary)',
                zIndex: 101
              }}
            >
              ✕
            </button>

            <Suspense fallback={<div style={{ color: 'var(--zenith-text-secondary)', fontSize: 12 }}>Loading presets...</div>}>
              {(() => {
                const PresetBrowser = React.lazy(() => import('../../../features/instrument_editor/components/PresetBrowser'));
                return (
                  <PresetBrowser
                    targetData={effect.settings}
                    presetType="effect"
                    engineType={effect.type}
                    onApplyPreset={(data) => {
                      handleMixerEffectChange(trackId, effect.id, data);
                      setShowPresetBrowser(false);
                    }}
                  />
                );
              })()}
            </Suspense>
          </div>
        )}
      </div>

      {/* BRANDED HARDWARE STATUS FOOTER */}
      <div className="dawg-plugin-footer">
        <div className="dawg-plugin-footer__left">
          <span
            className="dawg-plugin-footer__led"
            style={{
              backgroundColor: effect.bypass ? '#64748b' : categoryColors.primary,
              boxShadow: effect.bypass ? 'none' : `0 0 6px ${categoryColors.primary}`,
            }}
          />
          <span className="dawg-plugin-footer__status">
            {effect.bypass ? 'BYPASSED' : 'ACTIVE'}
          </span>
          <span className="dawg-plugin-footer__sep">•</span>
          <span className="dawg-plugin-footer__topology">{brand.topology}</span>
        </div>

        <div className="dawg-plugin-footer__right">
          <span style={{ color: categoryColors.secondary }}>{categoryColors.name.toUpperCase()}</span>
          <span className="dawg-plugin-footer__sep">//</span>
          <span>{DAWG_BRAND.company} {DAWG_BRAND.dspBadge}</span>
        </div>
      </div>

      {/* Confirmation Modal */}
      <ConfirmationModal
        isOpen={deleteConfirmation.isOpen}
        title="Delete Preset"
        message={`Delete preset "${deleteConfirmation.presetName}"? This cannot be undone.`}
        confirmText="Delete"
        cancelText="Cancel"
        variant="danger"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteConfirmation({ isOpen: false, presetId: null, presetName: '' })}
      />
    </div>
  );
};

export default PluginContainerV2;
