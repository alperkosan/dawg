/** Presets of the De-esser. It measures an S against the voice, so they fit a quiet voice and a loud one alike. */
const preset = (id, name, description, tags, settings) => ({ id: `deesser-${id}`, name, category: 'Vocal', description, tags, author: 'DAWG Factory', settings });

export const deesserPresets = [
  preset('natural', 'Natural', 'Only the S that jump out', ['soft', 'light', 'hafif', 'doğal'], { amount: 0.6, freq: 5500 }),
  preset('even', 'Even', 'Every S as loud as the voice wants it', ['vocal', 'vokal', 'dengeli'], { amount: 0.75, freq: 5500 }),
  preset('firm', 'Firm', 'For a harsh microphone or a bright mix', ['hard', 'harsh', 'sert', 'cızırtı'], { amount: 0.9, freq: 5000 }),
  preset('high', 'Thin S', 'For a high voice, whose S sits further up', ['female', 'high', 'ince', 'tiz'], { amount: 0.75, freq: 7000 }),
];
