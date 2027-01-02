/** Where the parts of the multiband compressor meet. MOST_BANDS and APART are those of public/worklets/multiband/bands.js, which a page module cannot import. */
export const MOST_BANDS = 4;
export const APART = 1.5;
const LOWEST = 30, HIGHEST = 16000;
export const NAMES = { 2: ['low', 'high'], 3: ['low', 'middle', 'high'], 4: ['low', 'lowMiddle', 'highMiddle', 'high'] };

const many = (v) => Math.min(MOST_BANDS, Math.max(2, Math.round(v.count))) - 1;
/** The cuts that are in use, as the processor hears them: in order, and never closer than APART */
export function cutsOf(v) {
  const cuts = [];
  for (let i = 0; i < many(v); i++) cuts.push(Math.max(v[`cut${i + 1}`], i ? cuts[i - 1] * APART : LOWEST));
  return cuts;
}
/** How far one of them can go without pushing its neighbours */
export function cutRange(v, i) {
  const cuts = cutsOf(v);
  return [i ? cuts[i - 1] * APART : LOWEST, i < cuts.length - 1 ? cuts[i + 1] / APART : HIGHEST];
}
