/**
 * Checks a file before it is uploaded: what this browser cannot play would only ever be silent.
 * Keep the list in step with server/src/utils/audioFile.ts.
 */
const EXTENSIONS = ['.wav', '.mp3', '.ogg', '.opus', '.flac', '.m4a', '.aac', '.webm'];
const MB = 1024 * 1024;

export const SOUND_ACCEPT = EXTENSIONS.join(',');
export const MAX_SOUND_SIZE = 200 * MB;
// Decoded audio takes many times the room of the file; above this the server's look at the header has to do
const MAX_CHECKED_SIZE = 40 * MB;

export const hasSoundName = (name) => EXTENSIONS.some((ending) => name.toLowerCase().endsWith(ending));

/** What can be told without opening the file. @returns {null | 'type' | 'size' | 'broken'} */
export function refusalAtSight({ name, size }) {
  if (!hasSoundName(name)) return 'type';
  if (size > MAX_SOUND_SIZE) return 'size';
  return size ? null : 'broken';
}

/** @returns {Promise<null | 'type' | 'size' | 'broken'>} why the file cannot be used, or null */
export async function refusal(file) {
  const seen = refusalAtSight(file);
  if (seen || file.size > MAX_CHECKED_SIZE) return seen;
  try {
    await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await file.arrayBuffer());
    return null;
  } catch {
    return 'broken';
  }
}

/**
 * Two takes of the same length have the same size, so only the contents tell whether a file is there already.
 * @returns {Promise<string|undefined>} undefined when it cannot be had; the file is then simply sent
 */
export async function fingerprint(file) {
  if (file.size > MAX_CHECKED_SIZE) return undefined;
  try {
    const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return undefined;
  }
}
