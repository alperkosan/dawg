/** How a clip becomes audio, as last chosen in the render dialog. Quick render uses the same, without asking. */
const KEY = 'dawg.renderSettings';
const TAILS = ['leave', 'cut', 'wrap'];
const DEFAULTS = { tailMode: 'leave', includeTrackEffects: true, includeMasterEffects: false };

export function renderSettings() {
  let kept = null;
  try { kept = JSON.parse(localStorage.getItem(KEY)); } catch { /* nothing kept, or nowhere to keep it */ }
  return {
    tailMode: TAILS.includes(kept?.tailMode) ? kept.tailMode : DEFAULTS.tailMode,
    includeTrackEffects: typeof kept?.includeTrackEffects === 'boolean' ? kept.includeTrackEffects : DEFAULTS.includeTrackEffects,
    includeMasterEffects: typeof kept?.includeMasterEffects === 'boolean' ? kept.includeMasterEffects : DEFAULTS.includeMasterEffects
  };
}

export function keepRenderSettings({ tailMode, includeTrackEffects, includeMasterEffects }) {
  try { localStorage.setItem(KEY, JSON.stringify({ tailMode, includeTrackEffects, includeMasterEffects })); } catch { /* asked again next time */ }
}
