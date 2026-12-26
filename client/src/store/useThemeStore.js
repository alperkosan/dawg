// src/store/useThemeStore.js - DAWG Nocturnal Underground Theme Engine (Unified v4)
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * Extract RGB values from hex (#RGB / #RRGGBB) or rgb()/rgba() color for alpha transparency
 */
export const hexToRGB = (color, fallback = '217, 70, 47') => {
  if (!color || typeof color !== 'string') return fallback;
  const trimmed = color.trim();

  const rgbMatch = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    return `${rgbMatch[1]}, ${rgbMatch[2]}, ${rgbMatch[3]}`;
  }

  let cleanHex = trimmed.replace('#', '');
  if (cleanHex.length === 3) {
    cleanHex = cleanHex.split('').map(ch => ch + ch).join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(cleanHex)) return fallback;

  const r = parseInt(cleanHex.substring(0, 2), 16);
  const g = parseInt(cleanHex.substring(2, 4), 16);
  const b = parseInt(cleanHex.substring(4, 6), 16);

  if ([r, g, b].some(Number.isNaN)) return fallback;
  return `${r}, ${g}, ${b}`;
};

/** Told by its own background, so a light theme someone makes themselves counts too. */
export const isLightTheme = (theme) => {
  const [r, g, b] = hexToRGB(theme?.zenith?.['bg-primary'], '5, 5, 7').split(', ').map(Number);
  return (r * 299 + g * 587 + b * 114) / 1000 > 140;
};

/**
 * Deterministic slug ID so persisted theme selection survives reloads cleanly
 */
export const slugId = (name = '') =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'custom';

export const THEME_CATEGORIES = [
  { id: 'all', labelTr: 'Tümü', labelEn: 'All' },
  { id: 'light', labelTr: 'Açık', labelEn: 'Light' },
  { id: 'underground', labelTr: 'Underground', labelEn: 'Underground' },
  { id: 'studio', labelTr: 'Stüdyo', labelEn: 'Studio' },
  { id: 'atmospheric', labelTr: 'Atmosferik', labelEn: 'Atmospheric' },
  { id: 'retro', labelTr: 'Retro & Neon', labelEn: 'Retro & Neon' },
  { id: 'custom', labelTr: 'Özel', labelEn: 'Custom' },
];

/**
 * Normalize & synchronize Zenith + legacy colors + derived RGB triplets.
 * Keeps every preset aligned with the Nocturnal Underground hardware geometry.
 */
const syncThemeTokens = (zenithInput = {}, colorsInput = {}) => {
  const bgPrimary = zenithInput['bg-primary'] || colorsInput.backgroundDeep || '#050507';
  const bgSecondary = zenithInput['bg-secondary'] || colorsInput.background || '#0B0B0F';
  const bgTertiary = zenithInput['bg-tertiary'] || colorsInput.surface || '#131319';
  const textPrimary = zenithInput['text-primary'] || colorsInput.text || '#F2EFEA';
  const textSecondary = zenithInput['text-secondary'] || colorsInput.textMuted || '#9A958D';
  const textTertiary = zenithInput['text-tertiary'] || '#64605B';
  const textDisabled = zenithInput['text-disabled'] || '#3F3D3B';

  const accentHot = zenithInput['accent-hot'] || '#D9462F';
  const accentWarm = zenithInput['accent-warm'] || '#D99B43';
  const accentCool = zenithInput['accent-cool'] || colorsInput.primary || '#F2EFEA';
  const accentCold = zenithInput['accent-cold'] || '#6F7891';

  const success = zenithInput['success'] || '#44C77B';
  const warning = zenithInput['warning'] || '#E09B3D';
  const error = zenithInput['error'] || accentHot;
  const info = zenithInput['info'] || '#7896C8';

  const bgPrimaryRgb = hexToRGB(bgPrimary, '5, 5, 7');
  const bgSecondaryRgb = hexToRGB(bgSecondary, '11, 11, 15');
  const bgTertiaryRgb = hexToRGB(bgTertiary, '19, 19, 25');
  const textPrimaryRgb = hexToRGB(textPrimary, '242, 239, 234');
  const textTertiaryRgb = hexToRGB(textTertiary, '95, 91, 86');
  const accentHotRgb = hexToRGB(accentHot, '217, 70, 47');

  const zenith = {
    'bg-primary': bgPrimary,
    'bg-secondary': bgSecondary,
    'bg-tertiary': bgTertiary,

    'accent-hot': accentHot,
    'accent-warm': accentWarm,
    'accent-cool': accentCool,
    'accent-cold': accentCold,

    'success': success,
    'warning': warning,
    'error': error,
    'info': info,

    'text-primary': textPrimary,
    'text-secondary': textSecondary,
    'text-tertiary': textTertiary,
    'text-disabled': textDisabled,

    'border-strong': zenithInput['border-strong'] || `rgba(${textPrimaryRgb}, 0.24)`,
    'border-medium': zenithInput['border-medium'] || colorsInput.border || `rgba(${textPrimaryRgb}, 0.12)`,
    'border-subtle': zenithInput['border-subtle'] || colorsInput.borderSubtle || `rgba(${textPrimaryRgb}, 0.06)`,

    'overlay-light': zenithInput['overlay-light'] || `rgba(${textPrimaryRgb}, 0.04)`,
    'overlay-medium': zenithInput['overlay-medium'] || `rgba(${textPrimaryRgb}, 0.09)`,
    'overlay-heavy': zenithInput['overlay-heavy'] || `rgba(${bgPrimaryRgb}, 0.94)`,

    'shadow-sm': zenithInput['shadow-sm'] || '0 2px 6px rgba(0, 0, 0, 0.55)',
    'shadow-md': zenithInput['shadow-md'] || '0 8px 24px rgba(0, 0, 0, 0.65)',
    'shadow-lg': zenithInput['shadow-lg'] || '0 16px 44px rgba(0, 0, 0, 0.78)',
    'shadow-xl': zenithInput['shadow-xl'] || '0 24px 64px rgba(0, 0, 0, 0.88)',

    'workspace-texture-accent': zenithInput['workspace-texture-accent'] || `rgba(${accentHotRgb}, 0.11)`,
    'workspace-grid-color': zenithInput['workspace-grid-color'] || `rgba(${textPrimaryRgb}, 0.026)`,
    'workspace-grid-size': zenithInput['workspace-grid-size'] || '48px',
    'workspace-gradient': zenithInput['workspace-gradient'] ?? null,
    'workspace-vignette': zenithInput['workspace-vignette'] ?? null,
    'workspace-gradient-opacity': zenithInput['workspace-gradient-opacity'] || '0.35',

    'font-primary': zenithInput['font-primary'] || "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif",
    'font-mono': zenithInput['font-mono'] || "'JetBrains Mono', 'Fira Code', 'Menlo', 'Monaco', monospace",

    // Smooth machined studio hardware radii
    'radius-sm': zenithInput['radius-sm'] || '6px',
    'radius-md': zenithInput['radius-md'] || '8px',
    'radius-lg': zenithInput['radius-lg'] || '10px',
    'radius-xl': zenithInput['radius-xl'] || '14px',

    'ease-out': zenithInput['ease-out'] || 'cubic-bezier(0.22, 1, 0.36, 1)',
    'ease-in-out': zenithInput['ease-in-out'] || 'cubic-bezier(0.4, 0, 0.2, 1)',
    'ease-smooth': zenithInput['ease-smooth'] || 'cubic-bezier(0.25, 0.46, 0.45, 0.94)',

    'duration-fast': zenithInput['duration-fast'] || '100ms',
    'duration-normal': zenithInput['duration-normal'] || '180ms',
    'duration-slow': zenithInput['duration-slow'] || '280ms',

    ...zenithInput,

    // Always recalculate derived RGB channels after overrides
    'bg-primary-rgb': bgPrimaryRgb,
    'bg-secondary-rgb': bgSecondaryRgb,
    'bg-tertiary-rgb': bgTertiaryRgb,
    'text-primary-rgb': textPrimaryRgb,
    'text-tertiary-rgb': textTertiaryRgb,
    'accent-hot-rgb': accentHotRgb,
    'accent-warm-rgb': hexToRGB(accentWarm, '217, 155, 67'),
    'accent-cool-rgb': hexToRGB(accentCool, '242, 239, 234'),
    'accent-cold-rgb': hexToRGB(accentCold, '111, 120, 145'),
    'success-rgb': hexToRGB(success, '68, 199, 123'),
    'warning-rgb': hexToRGB(warning, '224, 155, 61'),
    'error-rgb': hexToRGB(error, '217, 70, 47'),
    'info-rgb': hexToRGB(info, '120, 150, 200'),
  };

  const colors = {
    ...colorsInput,
    backgroundDeep: bgPrimary,
    background: bgSecondary,
    surface: bgTertiary,
    surfaceRaised: colorsInput.surfaceRaised || '#1C1C24',
    border: zenith['border-medium'],
    borderSubtle: zenith['border-subtle'],
    primary: colorsInput.primary || accentCool,
    accent: colorsInput.accent || accentHot,
    text: textPrimary,
    textMuted: textSecondary,
    textHeading: textPrimary,
  };

  return { zenith, colors };
};

/**
 * Nocturnal Underground Theme Creator
 */
const createTheme = (name, colors = {}, zenithOverrides = {}, meta = {}) => {
  const slug = meta.slug || slugId(name);
  const { zenith, colors: syncedColors } = syncThemeTokens(zenithOverrides, colors);

  return {
    id: meta.id || `theme-${slug}`,
    slug,
    code: meta.code || 'USR',
    name,
    category: meta.category || (meta.builtIn ? 'underground' : 'custom'),
    builtIn: Boolean(meta.builtIn),
    descriptionTr: meta.descriptionTr || 'Özel gece stüdyosu teması.',
    descriptionEn: meta.descriptionEn || 'Custom nocturnal studio theme.',
    effect: meta.effect || { type: 'none', opacity: 0.1, speed: 0.3, count: 18 },
    colors: syncedColors,
    zenith,
  };
};

// =================== UNIFIED NOCTURNAL UNDERGROUND THEME COLLECTION ===================
export const defaultThemes = [
  // ── UNDERGROUND FLAGSHIPS ────────────────────────────────────────
  createTheme(
    'Nocturnal 001',
    {
      primary: '#F2EFEA',
      accent: '#D9462F',
      backgroundDeep: '#171614',
      background: '#1D1C1A',
      surface: '#262523',
      surfaceRaised: '#2F2D2A',
      text: '#F2EFEA',
      textMuted: '#9A958D',
      border: 'rgba(242, 239, 234, 0.12)',
    },
    {
      // Warm like the lettering, and never down to black: a whole evening is spent looking at these
      'bg-primary': '#171614',
      'bg-secondary': '#1D1C1A',
      'bg-tertiary': '#262523',
      'accent-hot': '#D9462F',
      'accent-warm': '#D99B43',
      'accent-cool': '#F2EFEA',
      'accent-cold': '#6F7891',
      'text-primary': '#F2EFEA',
      'text-secondary': '#9A958D',
      'text-tertiary': '#7D786F',
      'text-disabled': '#57534D',
      'workspace-texture-accent': 'rgba(217, 70, 47, 0.13)',
      'workspace-grid-color': 'rgba(242, 239, 234, 0.026)',
      'workspace-grid-size': '56px',
      'workspace-gradient-opacity': '0.45',
    },
    {
      builtIn: true,
      code: '001',
      category: 'underground',
      descriptionTr: 'İmza gece stüdyosu — sıcak kömür grisi, kemik beyazı ve REC kızıl kor.',
      descriptionEn: 'Flagship night studio: warm charcoal, bone white, REC crimson ember, sodium amber.',
      effect: { type: 'none', opacity: 0.08, speed: 0.25 },
    }
  ),

  createTheme(
    'Concrete Berlin',
    {
      primary: '#C6FF2E',
      accent: '#C6FF2E',
      backgroundDeep: '#070809',
      background: '#0F1012',
      surface: '#17191C',
      surfaceRaised: '#212429',
      text: '#EFEFEA',
      textMuted: '#8E928C',
      border: 'rgba(239, 239, 234, 0.14)',
    },
    {
      'bg-primary': '#070809',
      'bg-secondary': '#0F1012',
      'bg-tertiary': '#17191C',
      'accent-hot': '#E04832',
      'accent-warm': '#E6B840',
      'accent-cool': '#C6FF2E',
      'accent-cold': '#6E7A85',
      'text-primary': '#EFEFEA',
      'text-secondary': '#8E928C',
      'text-tertiary': '#5A5E5A',
      'radius-sm': '3px',
      'radius-md': '5px',
      'radius-lg': '7px',
      'radius-xl': '10px',
      'workspace-texture-accent': 'rgba(198, 255, 46, 0.08)',
      'workspace-grid-color': 'rgba(239, 239, 234, 0.025)',
      'workspace-grid-size': '48px',
      'workspace-gradient-opacity': '0.35',
    },
    {
      builtIn: true,
      code: '002',
      category: 'underground',
      descriptionTr: 'Endüstriyel Berlin deposu — ham beton füme ve asit chartreuse.',
      descriptionEn: 'Industrial warehouse concrete charcoal with acid chartreuse.',
      effect: { type: 'none', opacity: 0.1, speed: 0.3 },
    }
  ),

  createTheme(
    'Ghetto Star (Zenith)',
    {
      primary: '#F0BE35',
      accent: '#82A6D9',
      backgroundDeep: '#06080D',
      background: '#0D1018',
      surface: '#151923',
      surfaceRaised: '#1E2432',
      text: '#F2F3F5',
      textMuted: '#929AA8',
      border: 'rgba(242, 243, 245, 0.11)',
    },
    {
      'bg-primary': '#06080D',
      'bg-secondary': '#0D1018',
      'bg-tertiary': '#151923',
      'accent-hot': '#E04638',
      'accent-warm': '#F0BE35',
      'accent-cool': '#82A6D9',
      'accent-cold': '#5D7091',
      'text-primary': '#F2F3F5',
      'text-secondary': '#929AA8',
      'text-tertiary': '#5C6473',
      'workspace-texture-accent': 'rgba(240, 190, 53, 0.09)',
      'workspace-grid-color': 'rgba(242, 243, 245, 0.025)',
      'workspace-grid-size': '44px',
      'workspace-gradient-opacity': '0.3',
    },
    {
      builtIn: true,
      code: '003',
      category: 'underground',
      descriptionTr: 'Klasik DAWG sokak konsolu — derin lacivert zemin, stüdyo altını ve çelik mavi.',
      descriptionEn: 'Classic DAWG street console — deep midnight obsidian, gold and steel.',
      effect: { type: 'none', opacity: 0.08, speed: 0.25 },
    }
  ),

  // ── LIGHT ────────────────────────────────────────────────────────
  createTheme(
    'Paper Daylight',
    {
      primary: '#1D1B18',
      accent: '#B93822',
      backgroundDeep: '#DDD9D1',
      background: '#EBE8E2',
      surface: '#F7F5F1',
      surfaceRaised: '#FFFFFF',
      text: '#1D1B18',
      textMuted: '#56514A',
    },
    {
      'bg-primary': '#DDD9D1',
      'bg-secondary': '#EBE8E2',
      'bg-tertiary': '#F7F5F1',
      'accent-hot': '#B93822',
      'accent-warm': '#8A5A10',
      'accent-cool': '#1D1B18',
      'accent-cold': '#4A5672',
      'success': '#1F7A45',
      'warning': '#8F5A0C',
      'error': '#B93822',
      'info': '#35639B',
      'text-primary': '#1D1B18',
      'text-secondary': '#56514A',
      'text-tertiary': '#6B655C',
      'text-disabled': '#A39D92',
      'shadow-sm': '0 1px 3px rgba(60, 50, 36, 0.16)',
      'shadow-md': '0 6px 18px rgba(60, 50, 36, 0.18)',
      'shadow-lg': '0 14px 36px rgba(60, 50, 36, 0.22)',
      'shadow-xl': '0 22px 56px rgba(60, 50, 36, 0.26)',
      'workspace-texture-accent': 'rgba(255, 252, 244, 0.7)',
      'workspace-grid-color': 'rgba(29, 27, 24, 0.045)',
      'workspace-grid-size': '56px',
      'workspace-gradient-opacity': '0.45',
    },
    {
      builtIn: true,
      code: '018',
      category: 'light',
      descriptionTr: 'Gündüz stüdyosu — sıcak kâğıt, mürekkep siyahı ve REC kırmızısı.',
      descriptionEn: 'The studio by day — warm paper, black ink, REC red.',
      effect: { type: 'none', opacity: 0.08, speed: 0.25 },
    }
  ),

  // Iznik tile: white glaze, cobalt drawing, turquoise, and the coral red the potters were known for
  createTheme(
    'Iznik Glaze',
    {
      primary: '#1B3A8C',
      accent: '#C2321D',
      backgroundDeep: '#DAE7EC',
      background: '#EDF4F6',
      surface: '#FBFEFE',
      surfaceRaised: '#FFFFFF',
      text: '#12204A',
      textMuted: '#40507A',
    },
    {
      'bg-primary': '#DAE7EC',
      'bg-secondary': '#EDF4F6',
      'bg-tertiary': '#FBFEFE',
      'accent-hot': '#C2321D',
      'accent-warm': '#875A12',
      'accent-cool': '#1B3A8C',
      'accent-cold': '#0B7285',
      'success': '#12704F',
      'warning': '#8A560A',
      'error': '#C2321D',
      'info': '#2559B0',
      'text-primary': '#12204A',
      'text-secondary': '#40507A',
      'text-tertiary': '#56648A',
      'text-disabled': '#93A0B8',
      'shadow-sm': '0 1px 3px rgba(24, 44, 96, 0.16)',
      'shadow-md': '0 6px 18px rgba(24, 44, 96, 0.17)',
      'shadow-lg': '0 14px 36px rgba(24, 44, 96, 0.2)',
      'shadow-xl': '0 22px 56px rgba(24, 44, 96, 0.24)',
      'workspace-texture-accent': 'rgba(250, 255, 255, 0.75)',
      'workspace-grid-color': 'rgba(27, 58, 140, 0.075)',
      'workspace-vignette': 'rgba(11, 114, 133, 0.16)',
      'workspace-grid-size': '72px',
      'workspace-gradient-opacity': '0.45',
    },
    {
      builtIn: true,
      code: '019',
      category: 'light',
      descriptionTr: 'İznik çinisi: sır beyazı zemin, kobalt çizgi, turkuaz ve mercan kırmızısı.',
      descriptionEn: 'Iznik tile: white glaze, cobalt lines, turquoise and coral red.',
      effect: { type: 'none', opacity: 0.08, speed: 0.25 },
    }
  ),

  // ── STUDIO & ANALOG ──────────────────────────────────────────────
  createTheme(
    'Analog Warmth',
    {
      primary: '#E5A93C',
      accent: '#E56A2C',
      backgroundDeep: '#0B0705',
      background: '#140D0A',
      surface: '#1E140F',
      surfaceRaised: '#2A1D16',
      text: '#F4E8DC',
      textMuted: '#A8917E',
      border: 'rgba(229, 169, 60, 0.15)',
    },
    {
      'bg-primary': '#0B0705',
      'bg-secondary': '#140D0A',
      'bg-tertiary': '#1E140F',
      'accent-hot': '#E56A2C',
      'accent-warm': '#E5A93C',
      'accent-cool': '#F2B863',
      'accent-cold': '#8C6248',
      'text-primary': '#F4E8DC',
      'text-secondary': '#A8917E',
      'text-tertiary': '#6E5A4C',
      'workspace-texture-accent': 'rgba(229, 106, 44, 0.12)',
      'workspace-grid-color': 'rgba(244, 232, 220, 0.024)',
      'workspace-grid-size': '48px',
      'workspace-gradient-opacity': '0.4',
    },
    {
      builtIn: true,
      code: '004',
      category: 'studio',
      descriptionTr: 'Analog kaset odası — koyu espresso zemin, yanık bakır ve VU metre kehribarı.',
      descriptionEn: 'Analog tape room — deep espresso black, burnt copper and sodium gold.',
      effect: { type: 'none', opacity: 0.09, speed: 0.2 },
    }
  ),

  createTheme(
    'Analog Warmth (Enhanced)',
    {
      primary: '#F5BD4F',
      accent: '#48C9B0',
      backgroundDeep: '#090604',
      background: '#120C08',
      surface: '#1B130D',
      surfaceRaised: '#271C14',
      text: '#F7EEE4',
      textMuted: '#AE9884',
      border: 'rgba(245, 189, 79, 0.16)',
    },
    {
      'bg-primary': '#090604',
      'bg-secondary': '#120C08',
      'bg-tertiary': '#1B130D',
      'accent-hot': '#E85D2A',
      'accent-warm': '#F5BD4F',
      'accent-cool': '#48C9B0',
      'accent-cold': '#7E644C',
      'text-primary': '#F7EEE4',
      'text-secondary': '#AE9884',
      'text-tertiary': '#6F5D4E',
      'workspace-texture-accent': 'rgba(245, 189, 79, 0.11)',
      'workspace-grid-color': 'rgba(245, 189, 79, 0.026)',
      'workspace-grid-size': '44px',
      'workspace-gradient-opacity': '0.42',
    },
    {
      builtIn: true,
      code: '005',
      category: 'studio',
      descriptionTr: 'Lambalı preamp mastering masası — pirinç altın ışıltı ve turkuaz LED dengesi.',
      descriptionEn: 'Tube preamp mastering desk — brass gold glow balanced by crisp teal LEDs.',
      effect: { type: 'sparkles', opacity: 0.13, count: 14, speed: 0.2, size: { min: 1, max: 2 } },
    }
  ),

  createTheme(
    'Arctic Minimal',
    {
      primary: '#9BD2EC',
      accent: '#E05545',
      backgroundDeep: '#06090C',
      background: '#0C1116',
      surface: '#141B22',
      surfaceRaised: '#1D2630',
      text: '#EEF3F7',
      textMuted: '#8B9AA8',
      border: 'rgba(238, 243, 247, 0.11)',
    },
    {
      'bg-primary': '#06090C',
      'bg-secondary': '#0C1116',
      'bg-tertiary': '#141B22',
      'accent-hot': '#E05545',
      'accent-warm': '#E6B84C',
      'accent-cool': '#9BD2EC',
      'accent-cold': '#5A7F99',
      'text-primary': '#EEF3F7',
      'text-secondary': '#8B9AA8',
      'text-tertiary': '#576470',
      'workspace-texture-accent': 'rgba(155, 210, 236, 0.08)',
      'workspace-grid-color': 'rgba(238, 243, 247, 0.028)',
      'workspace-grid-size': '48px',
      'workspace-gradient-opacity': '0.3',
    },
    {
      builtIn: true,
      code: '006',
      category: 'studio',
      descriptionTr: 'Sıfır altı mastering odası — soğuk arduvaz zemin ve ince buzul kontrastı.',
      descriptionEn: 'Sub-zero concrete slate with pale frost accents for surgical focus.',
      effect: { type: 'snow', opacity: 0.14, count: 22, speed: 0.4, size: { min: 1.5, max: 3 } },
    }
  ),

  // ── ATMOSPHERIC DARKROOM ─────────────────────────────────────────
  createTheme(
    'Ocean Deep',
    {
      primary: '#35C8D8',
      accent: '#E05565',
      backgroundDeep: '#040910',
      background: '#09121E',
      surface: '#101D2E',
      surfaceRaised: '#182A40',
      text: '#EBF4FA',
      textMuted: '#86A3B8',
      border: 'rgba(53, 200, 216, 0.14)',
    },
    {
      'bg-primary': '#040910',
      'bg-secondary': '#09121E',
      'bg-tertiary': '#101D2E',
      'accent-hot': '#E05565',
      'accent-warm': '#E6A845',
      'accent-cool': '#35C8D8',
      'accent-cold': '#4B78B5',
      'text-primary': '#EBF4FA',
      'text-secondary': '#86A3B8',
      'text-tertiary': '#526B7D',
      'workspace-texture-accent': 'rgba(53, 200, 216, 0.1)',
      'workspace-grid-color': 'rgba(235, 244, 250, 0.024)',
      'workspace-grid-size': '48px',
      'workspace-gradient-opacity': '0.35',
    },
    {
      builtIn: true,
      code: '007',
      category: 'atmospheric',
      descriptionTr: 'Derin sonar odası — abisal lacivert karanlık ve sakin kabarcık atmosferi.',
      descriptionEn: 'Abyssal sonar chamber — deep trench obsidian and subtle rising bubbles.',
      effect: { type: 'bubbles', opacity: 0.15, count: 12, speed: 0.3 },
    }
  ),

  createTheme(
    'Forest Twilight',
    {
      primary: '#63D471',
      accent: '#E0A83B',
      backgroundDeep: '#050906',
      background: '#0B120D',
      surface: '#131D16',
      surfaceRaised: '#1C2920',
      text: '#EAF2EB',
      textMuted: '#899E8D',
      border: 'rgba(99, 212, 113, 0.14)',
    },
    {
      'bg-primary': '#050906',
      'bg-secondary': '#0B120D',
      'bg-tertiary': '#131D16',
      'accent-hot': '#DF533A',
      'accent-warm': '#E0A83B',
      'accent-cool': '#63D471',
      'accent-cold': '#3E7A50',
      'text-primary': '#EAF2EB',
      'text-secondary': '#899E8D',
      'text-tertiary': '#546658',
      'workspace-texture-accent': 'rgba(99, 212, 113, 0.09)',
      'workspace-grid-color': 'rgba(234, 242, 235, 0.022)',
      'workspace-grid-size': '48px',
      'workspace-gradient-opacity': '0.3',
    },
    {
      builtIn: true,
      code: '008',
      category: 'atmospheric',
      descriptionTr: 'Yosun sığınağı — koyu zeytin beton ve alacakaranlık ateşböcekleri.',
      descriptionEn: 'Moss bunker olive concrete with subtle twilight fireflies.',
      effect: { type: 'fireflies', opacity: 0.2, count: 14, speed: 0.22, size: { min: 1.5, max: 2.8 } },
    }
  ),

  createTheme(
    'Sunset Vibes',
    {
      primary: '#F0884A',
      accent: '#E04F5F',
      backgroundDeep: '#0B0605',
      background: '#150C0A',
      surface: '#201310',
      surfaceRaised: '#2D1C17',
      text: '#F6ECE8',
      textMuted: '#AF9289',
      border: 'rgba(240, 136, 74, 0.15)',
    },
    {
      'bg-primary': '#0B0605',
      'bg-secondary': '#150C0A',
      'bg-tertiary': '#201310',
      'accent-hot': '#E04F5F',
      'accent-warm': '#F0884A',
      'accent-cool': '#F2C063',
      'accent-cold': '#8C5B54',
      'text-primary': '#F6ECE8',
      'text-secondary': '#AF9289',
      'text-tertiary': '#755C55',
      'workspace-texture-accent': 'rgba(224, 79, 95, 0.12)',
      'workspace-grid-color': 'rgba(246, 236, 232, 0.024)',
      'workspace-grid-size': '52px',
      'workspace-gradient-opacity': '0.4',
    },
    {
      builtIn: true,
      code: '009',
      category: 'atmospheric',
      descriptionTr: 'Gece yarısı ufku — yanık mercan, koyu bazalt ve sıcak parıltılar.',
      descriptionEn: 'After-hours horizon — dark basalt, ember coral and warm sparks.',
      effect: { type: 'sparkles', opacity: 0.14, count: 16, speed: 0.24, size: { min: 1, max: 2 } },
    }
  ),

  createTheme(
    'Desert Heat',
    {
      primary: '#E5AE4E',
      accent: '#D96236',
      backgroundDeep: '#0A0805',
      background: '#14100A',
      surface: '#1F1810',
      surfaceRaised: '#2B2217',
      text: '#F5EFE6',
      textMuted: '#A89B87',
      border: 'rgba(229, 174, 78, 0.14)',
    },
    {
      'bg-primary': '#0A0805',
      'bg-secondary': '#14100A',
      'bg-tertiary': '#1F1810',
      'accent-hot': '#D96236',
      'accent-warm': '#E5AE4E',
      'accent-cool': '#59B8A8',
      'accent-cold': '#8A6F4E',
      'text-primary': '#F5EFE6',
      'text-secondary': '#A89B87',
      'text-tertiary': '#6E6354',
      'workspace-texture-accent': 'rgba(229, 174, 78, 0.1)',
      'workspace-grid-color': 'rgba(245, 239, 230, 0.024)',
      'workspace-grid-size': '48px',
      'workspace-gradient-opacity': '0.35',
    },
    {
      builtIn: true,
      code: '010',
      category: 'atmospheric',
      descriptionTr: 'Gece çölü — kavruk kum taşı, toprak turuncusu ve serin vaha dengesi.',
      descriptionEn: 'Nocturnal dunes — scorched ochre, terracotta ember and cool oasis teal.',
      effect: { type: 'sparkles', opacity: 0.12, count: 14, speed: 0.2, size: { min: 1, max: 2 } },
    }
  ),

  createTheme(
    'Midnight Purple',
    {
      primary: '#B978FF',
      accent: '#F04178',
      backgroundDeep: '#07040C',
      background: '#0F0A17',
      surface: '#181124',
      surfaceRaised: '#231A33',
      text: '#EFEBF7',
      textMuted: '#9D91B3',
      border: 'rgba(185, 120, 255, 0.15)',
    },
    {
      'bg-primary': '#07040C',
      'bg-secondary': '#0F0A17',
      'bg-tertiary': '#181124',
      'accent-hot': '#F04178',
      'accent-warm': '#E69A50',
      'accent-cool': '#B978FF',
      'accent-cold': '#7A54B8',
      'text-primary': '#EFEBF7',
      'text-secondary': '#9D91B3',
      'text-tertiary': '#655A7A',
      'workspace-texture-accent': 'rgba(185, 120, 255, 0.1)',
      'workspace-grid-color': 'rgba(239, 235, 247, 0.035)',
      'workspace-grid-size': '44px',
      'workspace-gradient-opacity': '0.35',
    },
    {
      builtIn: true,
      code: '011',
      category: 'atmospheric',
      descriptionTr: 'Kadife sub-bass gecesi — koyu mor obsidyen ve sönük yıldız tozu.',
      descriptionEn: 'Velvet sub-bass dub — deep violet obsidian with understated starlight.',
      effect: { type: 'stars', opacity: 0.16, count: 40, speed: 0.16, size: { min: 1, max: 2.2 } },
    }
  ),

  createTheme(
    'Lavender Dreams',
    {
      primary: '#CFA8F5',
      accent: '#E66BA8',
      backgroundDeep: '#09070E',
      background: '#120E1B',
      surface: '#1B1628',
      surfaceRaised: '#261F36',
      text: '#F3EEF9',
      textMuted: '#A598B8',
      border: 'rgba(207, 168, 245, 0.14)',
    },
    {
      'bg-primary': '#09070E',
      'bg-secondary': '#120E1B',
      'bg-tertiary': '#1B1628',
      'accent-hot': '#E66BA8',
      'accent-warm': '#EAB58A',
      'accent-cool': '#CFA8F5',
      'accent-cold': '#7D89BF',
      'text-primary': '#F3EEF9',
      'text-secondary': '#A598B8',
      'text-tertiary': '#6B607D',
      'workspace-texture-accent': 'rgba(207, 168, 245, 0.09)',
      'workspace-grid-color': 'rgba(243, 238, 249, 0.032)',
      'workspace-grid-size': '44px',
      'workspace-gradient-opacity': '0.35',
    },
    {
      builtIn: true,
      code: '012',
      category: 'atmospheric',
      descriptionTr: 'Lo-fi lavanta sisi — yumuşak pastel vurgulu koyu gece çalışma alanı.',
      descriptionEn: 'Lo-fi lavender haze — muted twilight plum with drifting petals.',
      effect: { type: 'petals', opacity: 0.14, count: 16, speed: 0.3, size: { min: 2, max: 4 } },
    }
  ),

  // ── RETRO & NEON SUBCULTURE ──────────────────────────────────────
  createTheme(
    'Matrix Code',
    {
      primary: '#00FF41',
      accent: '#00FF41',
      backgroundDeep: '#000000',
      background: '#070C08',
      surface: '#0D160F',
      surfaceRaised: '#142217',
      text: '#D9FFE2',
      textMuted: '#58A86E',
      border: 'rgba(0, 255, 65, 0.18)',
    },
    {
      'bg-primary': '#000000',
      'bg-secondary': '#070C08',
      'bg-tertiary': '#0D160F',
      'accent-hot': '#FF3344',
      'accent-warm': '#D4FF38',
      'accent-cool': '#00FF41',
      'accent-cold': '#20A050',
      'text-primary': '#D9FFE2',
      'text-secondary': '#58A86E',
      'text-tertiary': '#2E6B3F',
      'font-primary': "'JetBrains Mono', 'Fira Code', 'Courier New', monospace",
      'radius-sm': '3px',
      'radius-md': '5px',
      'radius-lg': '7px',
      'radius-xl': '10px',
      'workspace-texture-accent': 'rgba(0, 255, 65, 0.09)',
      'workspace-grid-color': 'rgba(0, 255, 65, 0.04)',
      'workspace-grid-size': '32px',
      'workspace-gradient-opacity': '0.3',
    },
    {
      builtIn: true,
      code: '013',
      category: 'retro',
      descriptionTr: 'Korsan CRT terminali — mutlak siyah, fosfor yeşili ve dijital kod yağmuru.',
      descriptionEn: 'Pirate CRT terminal — pitch black, phosphor green and falling code.',
      effect: { type: 'matrix', opacity: 0.15, fontSize: 14, speed: 0.38 },
    }
  ),

  createTheme(
    '8-Bit Night',
    {
      primary: '#4ADE80',
      accent: '#FB923C',
      backgroundDeep: '#06080F',
      background: '#0E121E',
      surface: '#171D2E',
      surfaceRaised: '#222A40',
      text: '#E9EEF5',
      textMuted: '#8B95AB',
      border: 'rgba(233, 238, 245, 0.14)',
    },
    {
      'bg-primary': '#06080F',
      'bg-secondary': '#0E121E',
      'bg-tertiary': '#171D2E',
      'accent-hot': '#F43F5E',
      'accent-warm': '#FB923C',
      'accent-cool': '#4ADE80',
      'accent-cold': '#6088D8',
      'text-primary': '#E9EEF5',
      'text-secondary': '#8B95AB',
      'text-tertiary': '#59637A',
      'radius-sm': '3px',
      'radius-md': '5px',
      'radius-lg': '7px',
      'radius-xl': '10px',
      'workspace-texture-accent': 'rgba(74, 222, 128, 0.08)',
      'workspace-grid-color': 'rgba(74, 222, 128, 0.035)',
      'workspace-grid-size': '24px',
      'workspace-gradient-opacity': '0.25',
    },
    {
      builtIn: true,
      code: '014',
      category: 'retro',
      descriptionTr: 'Chiptune arcade gecesi — keskin hatlar, 24px piksel ızgara ve nane LED.',
      descriptionEn: 'Raw CRT arcade obsidian with 24px pixel grid and mint LEDs.',
      effect: { type: 'stars', opacity: 0.16, count: 28, speed: 0.26, size: { min: 1, max: 2 } },
    }
  ),

  createTheme(
    'Cyberpunk Neon',
    {
      primary: '#22E8DF',
      accent: '#FF2A7A',
      backgroundDeep: '#06040A',
      background: '#0D0914',
      surface: '#161021',
      surfaceRaised: '#211831',
      text: '#ECEAF5',
      textMuted: '#9B8FB3',
      border: 'rgba(34, 232, 223, 0.16)',
    },
    {
      'bg-primary': '#06040A',
      'bg-secondary': '#0D0914',
      'bg-tertiary': '#161021',
      'accent-hot': '#FF2A7A',
      'accent-warm': '#FF6B4A',
      'accent-cool': '#22E8DF',
      'accent-cold': '#7C5CFF',
      'text-primary': '#ECEAF5',
      'text-secondary': '#9B8FB3',
      'text-tertiary': '#63587A',
      'workspace-texture-accent': 'rgba(255, 42, 122, 0.11)',
      'workspace-grid-color': 'rgba(34, 232, 223, 0.03)',
      'workspace-grid-size': '40px',
      'workspace-gradient-opacity': '0.4',
    },
    {
      builtIn: true,
      code: '015',
      category: 'retro',
      descriptionTr: 'Gece yarısı asit cyberdeck — keskin camgöbeği, kızıl magenta ve ince scanlines.',
      descriptionEn: 'Midnight acid cyberdeck — surgical cyan, crimson magenta & subtle scanlines.',
      effect: { type: 'scanlines', opacity: 0.13, speed: 0.65 },
    }
  ),

  createTheme(
    'Retro Miami',
    {
      primary: '#1FD8F5',
      accent: '#F0388C',
      backgroundDeep: '#08040C',
      background: '#11091A',
      surface: '#1B1028',
      surfaceRaised: '#271838',
      text: '#F5ECF8',
      textMuted: '#A890B8',
      border: 'rgba(240, 56, 140, 0.18)',
    },
    {
      'bg-primary': '#08040C',
      'bg-secondary': '#11091A',
      'bg-tertiary': '#1B1028',
      'accent-hot': '#F0388C',
      'accent-warm': '#F2B84B',
      'accent-cool': '#1FD8F5',
      'accent-cold': '#8E5BF5',
      'text-primary': '#F5ECF8',
      'text-secondary': '#A890B8',
      'text-tertiary': '#6D587D',
      'workspace-texture-accent': 'rgba(240, 56, 140, 0.11)',
      'workspace-grid-color': 'rgba(31, 216, 245, 0.03)',
      'workspace-grid-size': '36px',
      'workspace-gradient-opacity': '0.38',
    },
    {
      builtIn: true,
      code: '016',
      category: 'retro',
      descriptionTr: '1984 Outrun synthwave — gece moru donanım ve perspektif ufuk ızgarası.',
      descriptionEn: '1984 Outrun synthwave — nocturnal violet hardware with perspective grid.',
      effect: { type: 'miami-grid', opacity: 0.12, speed: 0.42 },
    }
  ),

  createTheme(
    'Anime Vibes',
    {
      primary: '#D95BFF',
      accent: '#FF2E63',
      backgroundDeep: '#07030B',
      background: '#100818',
      surface: '#1A0F26',
      surfaceRaised: '#251736',
      text: '#F6EEFA',
      textMuted: '#AC93BA',
      border: 'rgba(217, 91, 255, 0.17)',
    },
    {
      'bg-primary': '#07030B',
      'bg-secondary': '#100818',
      'bg-tertiary': '#1A0F26',
      'accent-hot': '#FF2E63',
      'accent-warm': '#FF7096',
      'accent-cool': '#D95BFF',
      'accent-cold': '#7C6BFF',
      'text-primary': '#F6EEFA',
      'text-secondary': '#AC93BA',
      'text-tertiary': '#705B80',
      'workspace-texture-accent': 'rgba(255, 46, 99, 0.1)',
      'workspace-grid-color': 'rgba(217, 91, 255, 0.032)',
      'workspace-grid-size': '40px',
      'workspace-gradient-opacity': '0.38',
    },
    {
      builtIn: true,
      code: '017',
      category: 'retro',
      descriptionTr: 'Tokyo gece synth — sakura kırmızısı, elektrik mor ve süzülen yapraklar.',
      descriptionEn: 'Tokyo nocturnal synth — sakura crimson, electric violet & drifting petals.',
      effect: { type: 'petals', opacity: 0.15, count: 18, speed: 0.42, size: { min: 2, max: 3.8 } },
    }
  ),
];

const defaultThemeById = new Map(defaultThemes.map(t => [t.id, t]));
const defaultThemeByName = new Map(defaultThemes.map(t => [t.name, t]));

const mergePersistedThemes = (persistedThemes = []) => {
  const customThemes = [];
  for (const t of persistedThemes) {
    if (!t || !t.name) continue;
    const isBuiltIn = defaultThemeById.has(t.id) || defaultThemeByName.has(t.name) || t.builtIn;
    if (!isBuiltIn) {
      customThemes.push(
        createTheme(t.name, t.colors || {}, t.zenith || {}, {
          id: t.id,
          slug: t.slug || slugId(t.name),
          code: 'USR',
          category: 'custom',
          builtIn: false,
          descriptionTr: t.descriptionTr || t.description || 'Özel kullanıcı teması.',
          descriptionEn: t.descriptionEn || t.description || 'Custom user theme.',
          effect: t.effect,
        })
      );
    }
  }
  return [...defaultThemes, ...customThemes];
};

export const useThemeStore = create(
  persist(
    (set, get) => ({
      themes: defaultThemes,
      activeThemeId: defaultThemes[0].id,
      effectsEnabled: true,

      getActiveTheme: () => {
        const { themes, activeThemeId } = get();
        return themes.find(t => t.id === activeThemeId) || themes[0];
      },

      setActiveThemeId: (themeId) => {
        set({ activeThemeId: themeId });
      },

      setEffectsEnabled: (enabled) => set({ effectsEnabled: Boolean(enabled) }),

      toggleEffects: () => set(state => ({ effectsEnabled: !state.effectsEnabled })),

      addTheme: (newTheme) => {
        const uniqueSuffix = Date.now().toString(36).slice(-4);
        const created = createTheme(
          newTheme.name || 'Custom Studio',
          newTheme.colors || {},
          newTheme.zenith || {},
          {
            id: `theme-custom-${slugId(newTheme.name || 'custom')}-${uniqueSuffix}`,
            code: 'USR',
            category: 'custom',
            builtIn: false,
            descriptionTr: newTheme.descriptionTr || newTheme.description || 'Özel kullanıcı teması.',
            descriptionEn: newTheme.descriptionEn || newTheme.description || 'Custom user theme.',
            effect: newTheme.effect,
          }
        );
        set(state => ({
          themes: [...state.themes, created],
          activeThemeId: created.id,
        }));
        return created;
      },

      duplicateTheme: (themeId) => {
        const source = get().themes.find(t => t.id === themeId);
        if (!source) return null;
        return get().addTheme({
          name: `${source.name} (Copy)`,
          descriptionTr: source.descriptionTr,
          descriptionEn: source.descriptionEn,
          colors: { ...source.colors },
          zenith: { ...source.zenith },
          effect: source.effect ? { ...source.effect } : undefined,
        });
      },

      updateTheme: (themeId, updatedProperties) => set(state => ({
        themes: state.themes.map(theme => {
          if (theme.id !== themeId) return theme;
          const mergedZenith = { ...theme.zenith, ...(updatedProperties.zenith || {}) };
          const mergedColors = { ...theme.colors, ...(updatedProperties.colors || {}) };
          if (updatedProperties.colors) {
            if (updatedProperties.colors.backgroundDeep) mergedZenith['bg-primary'] = updatedProperties.colors.backgroundDeep;
            if (updatedProperties.colors.background) mergedZenith['bg-secondary'] = updatedProperties.colors.background;
            if (updatedProperties.colors.surface) mergedZenith['bg-tertiary'] = updatedProperties.colors.surface;
            if (updatedProperties.colors.primary) mergedZenith['accent-cool'] = updatedProperties.colors.primary;
            if (updatedProperties.colors.accent) mergedZenith['accent-hot'] = updatedProperties.colors.accent;
            if (updatedProperties.colors.text) mergedZenith['text-primary'] = updatedProperties.colors.text;
            if (updatedProperties.colors.textMuted) mergedZenith['text-secondary'] = updatedProperties.colors.textMuted;
          }
          const { zenith, colors } = syncThemeTokens(mergedZenith, mergedColors);
          return {
            ...theme,
            name: updatedProperties.name ?? theme.name,
            descriptionTr: updatedProperties.descriptionTr ?? theme.descriptionTr,
            descriptionEn: updatedProperties.descriptionEn ?? theme.descriptionEn,
            effect: updatedProperties.effect
              ? { ...(theme.effect || {}), ...updatedProperties.effect }
              : theme.effect,
            colors,
            zenith,
          };
        }),
      })),

      resetTheme: (themeId) => {
        const def = defaultThemeById.get(themeId);
        if (!def) return;
        set(state => ({
          themes: state.themes.map(t => (t.id === themeId ? def : t)),
        }));
      },

      deleteTheme: (themeId) => {
        const target = get().themes.find(t => t.id === themeId);
        if (!target || target.builtIn) return;
        const nextActiveId =
          get().activeThemeId === themeId ? defaultThemes[0].id : get().activeThemeId;
        set(state => ({
          activeThemeId: nextActiveId,
          themes: state.themes.filter(theme => theme.id !== themeId),
        }));
      },
    }),
    {
      name: 'dawg-nocturnal-theme-v2',
      version: 6,
      migrate: (persistedState) => {
        const merged = mergePersistedThemes(persistedState?.themes || []);
        const prevId = persistedState?.activeThemeId;
        const validId = merged.some(t => t.id === prevId) ? prevId : defaultThemes[0].id;
        return {
          themes: merged,
          activeThemeId: validId,
          effectsEnabled: persistedState?.effectsEnabled ?? true,
        };
      },
    }
  )
);
