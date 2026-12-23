/**
 * Note colours. A note wears its instrument's colour (the one on the channel
 * rack); how strong the colour is tells how hard the note is hit.
 */
export function parseHex(value) {
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value || '').trim())?.[1];
    if (!hex) return null;
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}

export const mix = (from, to, amount) => from.map((c, i) => Math.round(c + (to[i] - c) * amount));
export const css = (rgb, alpha = 1) => `rgba(${rgb.join(', ')}, ${alpha})`;

function luminance(rgb) {
    const [r, g, b] = rgb.map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
};

/** Of two inks, the one that reads better on the fill. */
export const inkOn = (fill, dark, light) => (contrast(fill, dark) >= contrast(fill, light) ? dark : light);

/** Fill for a velocity: soft notes sink towards the background, hard ones show the full colour. */
export function velocityFill(color, background, velocity = 100) {
    const strength = Math.max(0, Math.min(127, velocity)) / 127;
    return mix(background, color, 0.35 + 0.65 * strength);
}
