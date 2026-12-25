/** Vinyl presets. What a preset does not set comes from the defaults in pluginConfig.jsx. */
const preset = (id, name, category, description, settings) => ({ id, name, category, description, author: 'DAWG Factory', settings });

export const vinylPresets = [
  // For a melody or a loop
  preset('sampled-loop', 'Sampled Loop', 'Melody', 'A melody that seems to be cut from an old record', { wear: 0.5, wow: 0.35, flutter: 0.2, crackle: 0.45, hiss: 0.35 }),
  preset('dusty-keys', 'Dusty Keys', 'Melody', 'Soft top end and light dust for piano and keys', { wear: 0.35, wow: 0.25, flutter: 0.1, crackle: 0.3, hiss: 0.2 }),
  preset('second-hand', 'Second Hand', 'Melody', 'A well played copy: a little of everything', { wear: 0.25, wow: 0.15, flutter: 0.1, crackle: 0.25, hiss: 0.2 }),
  preset('warped-copy', 'Warped Copy', 'Melody', 'Left in the sun: the pitch leans with every turn', { wear: 0.4, wow: 0.9, flutter: 0.3, crackle: 0.3, hiss: 0.25 }),
  preset('sad-strings', 'Sad Strings', 'Melody', 'Slow drift and a dark tone for strings and voices', { wear: 0.6, wow: 0.5, flutter: 0.3, crackle: 0.2, hiss: 0.3 }),
  // Only the air around the sound
  preset('just-dust', 'Just Dust', 'Atmosphere', 'Crackle and hiss; the sound itself stays as it is', { wear: 0, wow: 0, flutter: 0, crackle: 0.5, hiss: 0.35 }),
  preset('breathing-dust', 'Breathing Dust', 'Atmosphere', 'Dust that rises and falls with the music', { wear: 0, wow: 0, flutter: 0, crackle: 0.65, hiss: 0.55, follow: 0.8 }),
  preset('quiet-room', 'Quiet Room', 'Atmosphere', 'A soft bed of surface noise, hardly a click', { wear: 0.15, wow: 0.1, flutter: 0, crackle: 0.08, hiss: 0.5 }),
  // Far gone
  preset('single-45', 'Jukebox 45', 'Old', 'A worn single, turning faster', { wear: 0.6, wow: 0.3, flutter: 0.35, crackle: 0.55, hiss: 0.4, rpm: 1 }),
  preset('shellac-78', 'Shellac 78', 'Old', 'A record from before the war: narrow, noisy, quick', { wear: 0.95, wow: 0.45, flutter: 0.5, crackle: 0.8, hiss: 0.75, rpm: 2 }),
  preset('tired-motor', 'Tired Motor', 'Old', 'The player gives up before the record does', { wear: 0.45, wow: 0.6, flutter: 1, crackle: 0.3, hiss: 0.3 }),
];
