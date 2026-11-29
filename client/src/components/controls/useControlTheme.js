/**
 * UNIFIED THEME HOOK FOR CONTROLS v3.0
 *
 * Derives ALL 7 plugin category palettes directly from PluginDesignSystem.jsx
 * so every Knob, Slider, Checkbox, Toggle, and ModeSelector matches its plugin's
 * DAWG Audio brand identity with zero color drift.
 */

import { useMemo } from 'react';
import { useThemeStore } from '@/store/useThemeStore';
import { CATEGORY_PALETTE, normalizeCategoryId } from '@/components/plugins/PluginDesignSystem';

const buildControlPalette = (cat, zenith = {}, colors = {}) => ({
  primary: cat.primary,
  secondary: cat.secondary,
  accent: cat.accent,
  background: `linear-gradient(180deg, ${zenith['bg-secondary'] || colors.background || 'var(--zenith-bg-secondary)'} 0%, ${zenith['bg-primary'] || colors.backgroundDeep || 'var(--zenith-bg-primary)'} 100%)`,
  track: zenith['border-medium'] || colors.border || 'var(--zenith-border-medium)',
  fill: cat.primary,
  fillGlow: cat.glow,
  text: zenith['text-primary'] || colors.text || 'var(--zenith-text-primary)',
  textMuted: zenith['text-secondary'] || colors.textMuted || 'var(--zenith-text-secondary)',
});

const CATEGORY_PALETTES = Object.fromEntries(
  Object.entries(CATEGORY_PALETTE).map(([key, cat]) => [key, buildControlPalette(cat)])
);

export const getCategoryKey = (pluginCategory) => {
  if (!pluginCategory) return null;
  return normalizeCategoryId(pluginCategory);
};

export const getCategoryPalettes = () => CATEGORY_PALETTES;

export const useControlTheme = (variant = 'default', category = null) => {
  const theme = useThemeStore((state) => {
    const found = state.themes.find((t) => t.id === state.activeThemeId);
    return found || state.themes[0];
  });

  return useMemo(() => {
    const { colors = {}, zenith = {} } = theme || {};

    const styles = {
      '--transition-fast': zenith?.['duration-fast'] || '150ms',
      '--transition-normal': zenith?.['duration-normal'] || '200ms',
      '--transition-slow': zenith?.['duration-slow'] || '300ms',
      '--ease-out': zenith?.['ease-out'] || 'cubic-bezier(0, 0, 0.2, 1)',
      '--ease-in-out': zenith?.['ease-in-out'] || 'cubic-bezier(0.4, 0, 0.2, 1)',
    };

    if (category) {
      const normalized = normalizeCategoryId(category);
      const rawCategory = CATEGORY_PALETTE[normalized];
      if (rawCategory) {
        const categoryColors = buildControlPalette(rawCategory, zenith, colors);
        return {
          colors: {
            background: categoryColors.background,
            backgroundHover: zenith['bg-tertiary'] || colors.surfaceRaised || 'var(--zenith-bg-tertiary)',
            track: categoryColors.track,
            fill: categoryColors.fill,
            fillGlow: categoryColors.fillGlow,
            text: categoryColors.text,
            textMuted: categoryColors.textMuted,
            indicator: categoryColors.primary,
            border: `${categoryColors.primary}38`,
            primary: categoryColors.primary,
            secondary: categoryColors.secondary,
            accent: categoryColors.accent,
          },
          styles,
        };
      }
    }

    const variants = {
      default: {
        background: colors.surface,
        backgroundHover: colors.surfaceRaised,
        track: colors.border,
        fill: colors.primary,
        fillGlow: `${colors.primary}40`,
        text: colors.text,
        textMuted: colors.textMuted,
        indicator: colors.primary,
        border: colors.borderSubtle,
        primary: colors.primary,
      },
      accent: {
        background: colors.surface,
        backgroundHover: colors.surfaceRaised,
        track: colors.border,
        fill: colors.accent || colors.primary,
        fillGlow: `${colors.accent || colors.primary}40`,
        text: colors.text,
        textMuted: colors.textMuted,
        indicator: colors.accent || colors.primary,
        border: colors.borderSubtle,
        primary: colors.accent || colors.primary,
      },
      minimal: {
        background: 'transparent',
        backgroundHover: 'rgba(255, 255, 255, 0.05)',
        track: 'rgba(255, 255, 255, 0.1)',
        fill: '#ffffff',
        fillGlow: 'rgba(255, 255, 255, 0.3)',
        text: '#ffffff',
        textMuted: 'rgba(255, 255, 255, 0.5)',
        indicator: '#ffffff',
        border: 'rgba(255, 255, 255, 0.1)',
        primary: '#ffffff',
      },
    };

    return {
      colors: variants[variant] || variants.default,
      styles,
    };
  }, [theme, variant, category]);
};

export default useControlTheme;
