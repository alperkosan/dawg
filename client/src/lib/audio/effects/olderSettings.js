/**
 * What a setting was before a new effect began to start with another value. Projects and presets that were saved without
 * it keep the sound they had: these fill what they leave out, before a window merges the defaults of a new effect.
 */
const OLDER = {
  limiter: { hold: 0, attack: 0.1, release: 100, lookahead: 5, placed: true }, // `placed`: its window leaves it where it stands
  modernreverb: { engine: 0 },
  moderndelay: { engine: 0, lowCut: 0, duck: 0, tempoSync: 0, noteDivision: 3, feedbackLeft: 0.4, filterFreq: 8000 },
  transientdesigner: { engine: 0 },
};

export const olderSettings = (type) => OLDER[String(type || '').toLowerCase().replaceAll('-', '')] || null;
