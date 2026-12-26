import { apiClient } from '@/services/api.js';
import { translate } from '@/store/useLocaleStore';

const SHOWN = 3;
const ONCE_MS = 30000;
const told = new Map(); // name -> when

/** Tells once which sounds could not be loaded, and why that may be. Opening a project comes by here twice. */
export function reportMissingSounds(names) {
  const now = Date.now();
  const unique = [...new Set(names)].filter((name) => !(now - told.get(name) < ONCE_MS));
  if (!unique.length) return;
  unique.forEach((name) => told.set(name, now));
  const more = unique.length > SHOWN ? ` +${unique.length - SHOWN}` : '';
  apiClient.showToast(translate('project.missingSounds', { names: unique.slice(0, SHOWN).join(', ') + more }), 'warning', 12000);
}

/** Does this running instrument play with fewer recordings than it asks for? */
export const lacksRecordings = (instrument) => Boolean(instrument?.sampleBuffers
  && instrument.multiSamples?.some(({ url }) => !instrument.sampleBuffers.get(url))) || Boolean(instrument?.back && lacksRecordings(instrument.back));
