/** Presets of the Gate. Where the line belongs depends on the recording, so it is the one thing to set by eye after choosing. */
const preset = (id, name, category, description, tags, settings) => ({ id: `gate-${id}`, name, category, description, tags, author: 'DAWG Factory', settings });

export const gatePresets = [
  preset('tight', 'Tight drum', 'Drums', 'Only the hit, its ring is cut short', ['kick', 'snare', 'tom', 'sıkı', 'kısa'], { threshold: -26, hysteresis: 6, range: 80, attack: 0.1, hold: 50, release: 60, lookahead: 2 }),
  preset('room', 'Less room on drums', 'Drums', 'The room behind the hits steps back and does not vanish', ['loop', 'oda', 'salon', 'room'], { threshold: -24, hysteresis: 5, range: 14, attack: 0.5, hold: 70, release: 180, lookahead: 2 }),
  preset('snare', 'Snare without the kick', 'Drums', 'Hears only the top, so the kick in the same microphone does not open it', ['trampet', 'mikrofon', 'bleed'], { threshold: -30, hysteresis: 6, range: 24, attack: 0.2, hold: 80, release: 120, lookahead: 2, low: 900 }),
  preset('voice', 'Voice between words', 'Vocal', 'Turns breath and room down in the pauses, softly', ['vokal', 'nefes', 'breath', 'dip gürültü'], { expand: 1, threshold: -34, ratio: 2, range: 14, attack: 3, hold: 120, release: 260, lookahead: 4, low: 100 }),
  preset('hum', 'Noise between notes', 'Guitar', 'Keeps an amp quiet while nobody plays, and lets notes ring out', ['gitar', 'guitar', 'hiss', 'hum', 'cızırtı', 'uğultu'], { threshold: -52, hysteresis: 8, range: 50, attack: 1, hold: 150, release: 500, lookahead: 2 }),
];
