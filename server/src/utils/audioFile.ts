/**
 * What counts as a sound file. The list holds what every current browser can play;
 * keep it in step with client/src/lib/audio/soundFile.js.
 */

import path from 'path';

const EXTENSIONS = ['.wav', '.mp3', '.ogg', '.opus', '.flac', '.m4a', '.aac', '.webm'];

/** The ending a sound is stored with, or null when the name belongs to something else. */
export function soundExtension(filename: string): string | null {
  const extension = path.extname(filename).toLowerCase() || '.wav';
  return EXTENSIONS.includes(extension) ? extension : null;
}

/** Looks at the first bytes, since a name and a mime type can say anything. */
export function looksLikeSound(file: Buffer): boolean {
  const text = (from: number, to: number) => file.toString('latin1', from, to);
  if (['RIFF', 'RF64'].includes(text(0, 4)) && text(8, 12) === 'WAVE') return true;
  if (['OggS', 'fLaC'].includes(text(0, 4)) || text(0, 3) === 'ID3') return true;
  if (text(4, 8) === 'ftyp') return true; // m4a
  if (file.length >= 4 && file.readUInt32BE(0) === 0x1a45dfa3) return true; // webm
  return file.length >= 2 && file[0] === 0xff && (file[1] & 0xe0) === 0xe0; // mp3 or aac without a tag
}
