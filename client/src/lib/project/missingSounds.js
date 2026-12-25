import { apiClient } from '@/services/api.js';
import { translate } from '@/store/useLocaleStore';

const SHOWN = 3;

/** Tells once which sounds of the opened project are silent, and why that may be. */
export function reportMissingSounds(names) {
  const unique = [...new Set(names)];
  if (!unique.length) return;
  const more = unique.length > SHOWN ? ` +${unique.length - SHOWN}` : '';
  apiClient.showToast(translate('project.missingSounds', { names: unique.slice(0, SHOWN).join(', ') + more }), 'warning', 12000);
}
