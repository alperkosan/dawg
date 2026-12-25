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

/** @returns {Promise<null | 'type' | 'size' | 'broken'>} why the file cannot be used, or null */
export async function refusal(file) {
  if (!EXTENSIONS.some((ending) => file.name.toLowerCase().endsWith(ending))) return 'type';
  if (file.size > MAX_SOUND_SIZE) return 'size';
  if (!file.size) return 'broken';
  if (file.size > MAX_CHECKED_SIZE) return null;
  try {
    await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await file.arrayBuffer());
    return null;
  } catch {
    return 'broken';
  }
}
