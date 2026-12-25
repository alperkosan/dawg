import React, { useLayoutEffect } from 'react';
import { useThemeStore, hexToRGB, isLightTheme } from '@/store/useThemeStore';
import { globalStyleCache } from '@/lib/rendering/StyleCache';
import { applyThemeCursors } from '@/lib/ui/cursorSystem';

const RGB_DERIVED_TOKENS = [
  ['bg-primary', '10, 14, 26'],
  ['bg-secondary', '21, 25, 34'],
  ['bg-tertiary', '30, 36, 47'],
  ['text-primary', '255, 255, 255'],
  ['text-tertiary', '107, 114, 128'],
  ['accent-hot', '255, 107, 53'],
  ['accent-warm', '255, 182, 39'],
  ['accent-cool', '78, 205, 196'],
  ['accent-cold', '85, 111, 181'],
  ['success', '34, 197, 94'],
  ['warning', '245, 158, 11'],
  ['error', '239, 68, 68'],
  ['info', '59, 130, 246'],
];

const CONTRAST_TOKEN_PAIRS = [
  ['accent-cool', 'on-accent-cool', '#4ECDC4'],
  ['accent-warm', 'on-accent-warm', '#FFB627'],
  ['accent-hot', 'on-accent-hot', '#FF6B35'],
  ['accent-cold', 'on-accent-cold', '#556FB5'],
  ['success', 'on-success', '#22C55E'],
  ['warning', 'on-warning', '#F59E0B'],
  ['error', 'on-error', '#EF4444'],
  ['info', 'on-info', '#3B82F6'],
];

function relativeLuminance(rgbTriplet) {
  const parts = String(rgbTriplet || '')
    .split(',')
    .map((v) => parseFloat(v.trim()) / 255);
  if (parts.length < 3 || parts.some(Number.isNaN)) return 0.5;
  const [r, g, b] = parts.map((c) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(lumA, lumB) {
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Automatically selects the highest WCAG 2.1 contrasting foreground text color
 * (dark theme base vs crisp white) against any solid accent/semantic fill.
 */
export function pickContrastingText(bgColor, darkCandidate = '#05080D', lightCandidate = '#FFFFFF') {
  const bgLum = relativeLuminance(hexToRGB(bgColor, '78, 205, 196'));
  const darkLum = relativeLuminance(hexToRGB(darkCandidate, '5, 8, 13'));
  const lightLum = relativeLuminance(hexToRGB(lightCandidate, '255, 255, 255'));
  const darkRatio = contrastRatio(bgLum, darkLum);
  const lightRatio = contrastRatio(bgLum, lightLum);

  if (Math.max(darkRatio, lightRatio) >= 4.5) {
    return darkRatio >= lightRatio ? darkCandidate : lightCandidate;
  }

  // Minimax WCAG guarantee: pure #000000 vs #FFFFFF achieves >= 4.58:1 for every sRGB color
  return contrastRatio(bgLum, 0) >= contrastRatio(bgLum, 1) ? '#000000' : '#FFFFFF';
}

/**
 * ThemeProvider - Zenith Design System Integration
 * Synchronously applies all Zenith + legacy CSS custom properties before paint,
 * computes derived RGB triplets and WCAG foreground contrast tokens,
 * invalidates StyleCache, and then notifies canvas renderers via 'themeChanged'.
 */
export const ThemeProvider = ({ children }) => {
  const activeTheme = useThemeStore((state) => {
    const found = state.themes.find((t) => t.id === state.activeThemeId);
    return found || state.themes[0];
  });
  const effectsEnabled = useThemeStore((state) => state.effectsEnabled);

  useLayoutEffect(() => {
    if (!activeTheme) return;
    const root = document.documentElement;
    const z = activeTheme.zenith || {};
    const c = activeTheme.colors || {};

    // 1. Apply Zenith design tokens (and clean up null/undefined optional tokens)
    Object.entries(z).forEach(([key, value]) => {
      const cssVarName = `--zenith-${key}`;
      if (value === null || value === undefined) {
        root.style.removeProperty(cssVarName);
      } else {
        root.style.setProperty(cssVarName, String(value));
      }
    });

    // 2. Always compute fresh RGB triplets from current Zenith tokens
    RGB_DERIVED_TOKENS.forEach(([token, fallback]) => {
      const source = z[token];
      if (source) {
        root.style.setProperty(`--zenith-${token}-rgb`, hexToRGB(source, fallback));
      }
    });

    // 3. Apply legacy color variables mapped to the active theme
    Object.entries(c).forEach(([key, value]) => {
      if (value === null || value === undefined) return;
      const cssVarName = `--color-${key.replace(/([A-Z])/g, '-$1').toLowerCase()}`;
      root.style.setProperty(cssVarName, String(value));
    });

    const bgPrimary = z['bg-primary'] || c.backgroundDeep || '#0A0E1A';
    const bgSecondary = z['bg-secondary'] || c.background || '#151922';
    const bgTertiary = z['bg-tertiary'] || c.surface || '#1E242F';
    const accentCool = z['accent-cool'] || c.accent || '#4ECDC4';
    const accentWarm = z['accent-warm'] || c.primary || '#FFB627';
    const errorColor = z['error'] || '#EF4444';
    const textPrimary = z['text-primary'] || c.text || '#FFFFFF';
    const textSecondary = z['text-secondary'] || c.textMuted || '#A1A8B5';
    const textDisabled = z['text-disabled'] || '#4B5563';
    const borderMedium = z['border-medium'] || c.border || 'rgba(255, 255, 255, 0.1)';
    const borderSubtle = z['border-subtle'] || c.borderSubtle || 'rgba(255, 255, 255, 0.05)';

    // 4. Compute automatic WCAG contrasting foreground tokens for every accent & semantic fill
    const darkInk = relativeLuminance(hexToRGB(bgPrimary, '10, 14, 26')) < 0.06 ? bgPrimary : '#05080D';
    CONTRAST_TOKEN_PAIRS.forEach(([sourceToken, targetToken, fallback]) => {
      const fill = z[sourceToken] || fallback;
      const fg = pickContrastingText(fill, darkInk, '#FFFFFF');
      root.style.setProperty(`--zenith-${targetToken}`, fg);
    });
    const onAccentCool = pickContrastingText(accentCool, darkInk, '#FFFFFF');
    root.style.setProperty('--zenith-text-on-accent', onAccentCool);
    root.style.setProperty('--zenith-text-inverse', onAccentCool);

    // Explicit legacy aliases so inline root vars stay synchronized with zenith tokens
    root.style.setProperty('--color-background', bgPrimary);
    root.style.setProperty('--color-background-deep', bgPrimary);
    root.style.setProperty('--color-surface', bgSecondary);
    root.style.setProperty('--color-surface-1', bgSecondary);
    root.style.setProperty('--color-surface-2', bgTertiary);
    root.style.setProperty('--color-border', borderMedium);
    root.style.setProperty('--color-border-subtle', borderSubtle);
    root.style.setProperty('--color-text', textPrimary);
    root.style.setProperty('--color-text-primary', textPrimary);
    root.style.setProperty('--color-text-secondary', textSecondary);
    root.style.setProperty('--color-text-muted', textSecondary);
    root.style.setProperty('--color-text-disabled', textDisabled);
    root.style.setProperty('--color-text-inverse', onAccentCool);
    root.style.setProperty('--color-accent-primary', accentCool);
    root.style.setProperty('--color-accent-primary-rgb', hexToRGB(accentCool, '78, 205, 196'));
    root.style.setProperty('--color-accent-secondary', accentWarm);
    root.style.setProperty('--color-accent-danger', errorColor);

    // Fixed blacks and whites follow these: --zenith-shade scales a black shadow or recess,
    // --zenith-lift-rgb is what a surface is washed with to stand out
    const light = isLightTheme(activeTheme);
    root.style.colorScheme = light ? 'light' : 'dark';
    root.style.setProperty('--zenith-shade', light ? '0.3' : '1');
    root.style.setProperty('--zenith-lift-rgb', light ? hexToRGB(textPrimary) : '255, 255, 255');
    root.setAttribute('data-theme-mode', light ? 'light' : 'dark');

    // 5. Apply theme ID as data attribute for theme-specific CSS patterns
    const themeSlug = activeTheme.slug || activeTheme.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    root.setAttribute('data-theme-id', themeSlug);
    root.setAttribute('data-theme-name', activeTheme.name);
    root.setAttribute('data-theme-category', activeTheme.category || 'underground');
    root.setAttribute('data-effects-enabled', effectsEnabled ? 'true' : 'false');

    // 5.5 Apply unified theme-synced SVG studio cursors (--dawg-cursor-*)
    applyThemeCursors(root, {
      bgPrimary,
      bgSecondary,
      bgTertiary,
      textPrimary,
      textSecondary,
      accentHot: z['accent-hot'] || errorColor,
      accentWarm,
      accentCool,
      success: z['success'] || '#44C77B',
      info: z['info'] || '#7896C8',
      error: errorColor,
    });

    // 6. Synchronously invalidate StyleCache BEFORE notifying canvas renderers
    globalStyleCache.invalidate();

    // 7. Notify all canvas renderers now that CSS variables & StyleCache are fresh
    window.dispatchEvent(
      new CustomEvent('themeChanged', {
        detail: { themeId: activeTheme.id, themeName: activeTheme.name, themeSlug },
      })
    );
  }, [activeTheme, effectsEnabled]);

  return children;
};
