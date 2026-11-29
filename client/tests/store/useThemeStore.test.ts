/**
 * @fileoverview Integration tests for useThemeStore
 * Tests the Zenith theme system.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useThemeStore, hexToRGB } from '@/store/useThemeStore';
import { pickContrastingText } from '@/components/ThemeProvider';

describe('useThemeStore', () => {
    it('should have built-in themes', () => {
        const state = useThemeStore.getState();
        expect(state.themes.length).toBeGreaterThan(0);
        expect(state.activeThemeId).toBeDefined();
    });

    it('should have getActiveTheme function', () => {
        const { getActiveTheme } = useThemeStore.getState();
        expect(typeof getActiveTheme).toBe('function');

        const activeTheme = getActiveTheme();
        expect(activeTheme).toBeDefined();
        expect(activeTheme.name).toBeDefined();
        expect(activeTheme.colors).toBeDefined();
        expect(activeTheme.zenith).toBeDefined();
    });

    it('should have Zenith design tokens in active theme', () => {
        const { getActiveTheme } = useThemeStore.getState();
        const theme = getActiveTheme();

        // Check for critical Zenith tokens
        expect(theme.zenith['bg-primary']).toBeDefined();
        expect(theme.zenith['bg-secondary']).toBeDefined();
        expect(theme.zenith['accent-hot']).toBeDefined();
        expect(theme.zenith['text-primary']).toBeDefined();
    });

    it('should switch themes', () => {
        const state = useThemeStore.getState();
        const themes = state.themes;

        // Switch to a different theme
        const differentTheme = themes.find(t => t.id !== state.activeThemeId);
        if (differentTheme) {
            state.setActiveThemeId(differentTheme.id);
            expect(useThemeStore.getState().activeThemeId).toBe(differentTheme.id);
        }
    });

    it('should have theme presets with correct structure', () => {
        const { themes } = useThemeStore.getState();

        themes.forEach(theme => {
            // Each theme should have core properties
            expect(theme.id).toBeDefined();
            expect(theme.name).toBeDefined();
            expect(typeof theme.name).toBe('string');

            // Each theme should have color palette
            expect(theme.colors.background).toBeDefined();
            expect(theme.colors.primary).toBeDefined();
            expect(theme.colors.text).toBeDefined();
        });
    });

    it('should have workspace texture tokens', () => {
        const { getActiveTheme } = useThemeStore.getState();
        const theme = getActiveTheme();

        // Workspace texture tokens (premium feature)
        expect(theme.zenith['workspace-grid-size']).toBeDefined();
    });

    it('should compute WCAG AA+ contrasting foreground text for all built-in theme accents', () => {
        const lum = (hex: string) => {
            const parts = hexToRGB(hex).split(',').map(v => parseFloat(v.trim()) / 255);
            const [r, g, b] = parts.map(c => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const ratio = (a: string, b: string) => {
            const la = lum(a);
            const lb = lum(b);
            return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
        };

        const { themes } = useThemeStore.getState();
        const accentKeys = ['accent-cool', 'accent-warm', 'accent-hot', 'accent-cold', 'success', 'warning', 'error', 'info'];

        for (const theme of themes) {
            const darkInk = theme.zenith['bg-primary'];
            for (const key of accentKeys) {
                const bg = theme.zenith[key];
                const fg = pickContrastingText(bg, darkInk, '#FFFFFF');
                expect(ratio(bg, fg)).toBeGreaterThanOrEqual(4.5);
            }
        }

        // Regression check: Matrix Code neon green (#00FF41) must pick dark ink (#000000), never white/green
        const matrix = themes.find(t => t.name === 'Matrix Code');
        expect(matrix).toBeDefined();
        expect(pickContrastingText(matrix!.zenith['accent-cool'], matrix!.zenith['bg-primary'], '#FFFFFF')).toBe('#000000');
    });
});
