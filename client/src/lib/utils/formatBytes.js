const UNITS = ['B', 'KB', 'MB', 'GB'];

/** "1,5 GB" in Turkish, "1.5 GB" in English. Three digits at most: nobody decides anything by the fourth. */
export function formatBytes(bytes, locale = 'tr') {
  const step = bytes < 1 ? 0 : Math.min(UNITS.length - 1, Math.floor(Math.log2(bytes) / 10));
  const number = bytes / 1024 ** step;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: number < 10 ? 1 : 0 }).format(number)} ${UNITS[step]}`;
}

const NEARLY = 0.8;
/** How close to a limit: the user hears of it while there is still time to do something. */
export const fullness = (used, limit) => (used >= limit ? 'full' : used >= limit * NEARLY ? 'nearly' : 'roomy');
