/**
 * The light outside the studio: the entry screens follow the hour on the user's own clock.
 * One table feeds both the canvas (numbers) and the styles (custom properties).
 */
import { useEffect, useState } from 'react';

const RED = [217, 70, 47];

export const DAY_PARTS = {
  // Low sun through mist, coming in from the left
  morning: {
    from: 5, light: true,
    base: [205, 215, 223], ink: [22, 27, 34], hot: [168, 44, 24], card: [226, 232, 236],
    sun: { x: 0.76, y: 0.66, rgb: [255, 176, 128], a: 0.8, mid: [250, 208, 184], midA: 0.5 },
    cold: { rgb: [150, 172, 192], a: 0.45 },
    shaft: { theta: 0.5, rgb: [255, 240, 222], a: 0.32, edge: [255, 214, 180], edgeA: 0.14 },
    vignette: { rgb: [104, 128, 150], a: 0.34 },
    beam: { rgb: [255, 236, 216], edge: [255, 214, 186], a: 0.75 },
  },
  // Noon sky: deep overhead, pale at the horizon, the sun high up and its light falling from there
  day: {
    from: 11, light: true,
    base: [226, 236, 241], top: [112, 172, 220], ink: [16, 24, 33], hot: [168, 40, 22], card: [240, 246, 249],
    sun: { x: 0.79, y: 0.13, rgb: [255, 255, 250], a: 0.92, mid: [236, 246, 252], midA: 0.34 },
    cold: { rgb: [226, 236, 241], a: 0 },
    shaft: { theta: 0.34, rgb: [255, 255, 255], a: 0.2, edge: [255, 255, 255], edgeA: 0.1 },
    vignette: { rgb: [92, 146, 190], a: 0.22 },
    beam: { rgb: [255, 255, 255], edge: [255, 255, 255], a: 0.7 },
  },
  // Sun on the horizon, the room already dim
  evening: {
    from: 17, light: false,
    base: [38, 24, 38], ink: [248, 236, 226], hot: [240, 112, 74], card: [44, 28, 42],
    sun: { x: 0.74, y: 0.92, rgb: [244, 122, 58], a: 0.78, mid: [164, 62, 62], midA: 0.46 },
    cold: { rgb: [52, 50, 96], a: 0.5 },
    shaft: { theta: -0.72, rgb: [255, 190, 130], a: 0.09, edge: [244, 122, 58], edgeA: 0.05 },
    vignette: { rgb: [14, 8, 22], a: 0.55 },
    beam: { rgb: [255, 196, 140], edge: [240, 120, 70], a: 0.16 },
  },
  night: {
    from: 21, light: false,
    base: [5, 5, 7], ink: [242, 239, 234], hot: RED, card: [12, 12, 16],
    sun: { x: 0.68, y: 0.44, rgb: [196, 56, 36], a: 0.14, mid: [116, 34, 24], midA: 0.07 },
    cold: { rgb: [38, 46, 72], a: 0.14 },
    shaft: { theta: -0.24, rgb: [255, 194, 148], a: 0.02, edge: [217, 74, 46], edgeA: 0.008 },
    vignette: { rgb: [0, 0, 0], a: 0.76 },
    beam: { rgb: [248, 158, 108], edge: [212, 82, 46], a: 0.014 },
  },
};

export function dayPartAt(hour) {
  if (hour >= DAY_PARTS.night.from || hour < DAY_PARTS.morning.from) return 'night';
  if (hour >= DAY_PARTS.evening.from) return 'evening';
  return hour >= DAY_PARTS.day.from ? 'day' : 'morning';
}

/** While developing, `?hour=8` shows another time of day. */
function currentHour() {
  if (import.meta.env.DEV && typeof window !== 'undefined') {
    const forced = new URLSearchParams(window.location.search).get('hour');
    if (forced !== null && forced !== '' && Number.isFinite(Number(forced))) return Number(forced);
  }
  return new Date().getHours();
}

const list = (rgb) => rgb.join(', ');

/** Custom properties for an entry screen's root element. */
export function dayPartStyle(part) {
  const p = DAY_PARTS[part];
  return {
    colorScheme: p.light ? 'light' : 'dark',
    '--day-base': list(p.base),
    // Only noon has a sky that deepens upwards
    ...(p.top && { '--day-top': list(p.top), '--day-top-a': 1 }),
    '--day-ink': list(p.ink),
    '--day-hot': list(p.hot),
    '--day-card': list(p.card),
    '--day-sun': list(p.sun.rgb),
    '--day-sun-a': p.sun.a,
    '--day-sun-x': `${p.sun.x * 100}%`,
    '--day-sun-y': `${p.sun.y * 100}%`,
    '--day-cold': list(p.cold.rgb),
    '--day-cold-a': p.cold.a,
    '--day-edge': list(p.vignette.rgb),
    '--day-edge-a': p.vignette.a,
    '--day-beam': list(p.beam.rgb),
    '--day-beam-edge': list(p.beam.edge),
    // Faint text needs more ink on a bright wall than light text needs in the dark
    '--day-k': p.light ? 1.75 : part === 'evening' ? 1.45 : 1,
    // The logo is drawn with this one
    '--zenith-text-primary': `rgb(${list(p.ink)})`,
  };
}

/** The current part of the day; moves on by itself if the screen stays open. */
export function useDayPart() {
  const [part, setPart] = useState(() => dayPartAt(currentHour()));
  useEffect(() => {
    const update = () => setPart(dayPartAt(currentHour()));
    const id = setInterval(update, 30_000);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return part;
}
