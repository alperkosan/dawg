import { NOTE_NAMES } from '@/lib/music/ScaleSystem';

export const nameOfNote = (pitch) => { const n = Math.round(pitch); return `${NOTE_NAMES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`; };
