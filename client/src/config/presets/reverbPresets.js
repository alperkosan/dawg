/**
 * REVERB PRESETS
 *
 * Written for the sound they go on, as an insert on its channel: Mix is set so the sound stays in front.
 * On a send, turn Mix to 100 %.
 */
const SPACE = { room: 0, hall: 1, plate: 2, spring: 3, chamber: 4 };

const preset = (id, name, category, description, tags, space, settings) => ({
  id,
  name,
  category,
  description,
  tags,
  author: 'DAWG Audio',
  settings: {
    engine: 0, direct: 1, distance: 0.5, duck: 0,
    reverbAlgorithm: SPACE[space],
    size: 0.6,
    decay: 1.9,
    damping: 0.4,
    preDelay: 0.018,
    wet: 0.25,
    earlyLateMix: 0.65,
    diffusion: 0.8,
    width: 1,
    modDepth: 0.3,
    modRate: 0.5,
    lowCut: 180,
    highCut: 14000,
    shimmer: 0,
    ...settings,
  },
});

export const reverbPresets = [
  // === CLASSIC SPACES ===
  preset('room', 'Room', 'Classic Spaces', 'Puts a dry sound in a real room', ['natural', 'tight', 'recording'], 'room',
    { size: 0.5, decay: 0.7, damping: 0.4, preDelay: 0.004, wet: 0.28, earlyLateMix: 0.45, modDepth: 0.15, lowCut: 140, highCut: 13000 }),
  preset('hall', 'Hall', 'Classic Spaces', 'Wide and open, for keys and strings', ['natural', 'spacious', 'classical'], 'hall',
    { size: 0.75, decay: 2.6, damping: 0.42, preDelay: 0.026, wet: 0.28, earlyLateMix: 0.7, width: 1.1, lowCut: 190, highCut: 12500 }),
  preset('cathedral', 'Cathedral', 'Classic Spaces', 'Stone walls, long and dark at the end', ['epic', 'long', 'ambient'], 'hall',
    { size: 1, decay: 6.2, damping: 0.55, preDelay: 0.042, wet: 0.32, earlyLateMix: 0.85, diffusion: 0.9, width: 1.15, modDepth: 0.35, modRate: 0.35, lowCut: 240, highCut: 9500 }),
  preset('chamber', 'Chamber', 'Classic Spaces', 'Smooth and even, sits behind anything', ['vintage', 'recording', 'smooth'], 'chamber',
    { size: 0.6, decay: 1.4, damping: 0.45, preDelay: 0.014, wet: 0.26, earlyLateMix: 0.6, lowCut: 170, highCut: 11500 }),

  // === VINTAGE HARDWARE ===
  preset('plate', 'Plate', 'Vintage Hardware', 'Dense and bright at once, for claps, snares and voices', ['vintage', 'bright', 'plate'], 'plate',
    { size: 0.65, decay: 1.7, damping: 0.18, preDelay: 0.008, wet: 0.24, earlyLateMix: 0.9, diffusion: 0.95, modDepth: 0.25, lowCut: 260, highCut: 17000 }),
  preset('spring', 'Spring', 'Vintage Hardware', 'Guitar amp coil, a little chirp', ['vintage', 'spring', 'surf'], 'spring',
    { size: 0.55, decay: 1.5, damping: 0.6, preDelay: 0, wet: 0.3, earlyLateMix: 0.85, diffusion: 0.25, width: 0.8, modDepth: 0.2, lowCut: 220, highCut: 5500 }),

  // === CREATIVE ===
  preset('vocal', 'Vocal', 'Creative', 'Silky plate that waits for the word to end', ['vocal', 'warm', 'musical'], 'plate',
    { size: 0.7, decay: 1.6, damping: 0.32, preDelay: 0.045, wet: 0.2, earlyLateMix: 0.95, diffusion: 0.95, width: 1.1, lowCut: 320, highCut: 12000 }),
  preset('wide-air', 'Wide Air', 'Creative', 'Only the open top, lifts plucks and bells without mud', ['air', 'wide', 'bright'], 'plate',
    { size: 0.9, decay: 2.8, damping: 0.05, preDelay: 0.024, wet: 0.24, earlyLateMix: 1, diffusion: 1, width: 1.25, modDepth: 0.45, modRate: 0.4, lowCut: 700, highCut: 20000 }),
  preset('night-drive', 'Night Drive', 'Creative', 'Dark cloud behind trap melodies', ['dark', 'trap', 'melody'], 'hall',
    { size: 0.85, decay: 3.4, damping: 0.72, preDelay: 0.03, wet: 0.34, earlyLateMix: 0.9, width: 1.2, modDepth: 0.5, modRate: 0.3, lowCut: 230, highCut: 6500 }),
  preset('ambient', 'Ambient', 'Creative', 'Turns single notes into a landscape', ['ambient', 'infinite', 'cinematic'], 'hall',
    { size: 1, decay: 11, damping: 0.45, preDelay: 0.05, wet: 0.45, earlyLateMix: 1, diffusion: 1, width: 1.25, modDepth: 0.6, modRate: 0.25, lowCut: 220, highCut: 10000, shimmer: 0.15 }),
  preset('shimmer', 'Shimmer', 'Creative', 'An octave rises out of the tail', ['shimmer', 'ethereal', 'cinematic'], 'hall',
    { size: 0.95, decay: 7, damping: 0.25, preDelay: 0.04, wet: 0.42, earlyLateMix: 1, diffusion: 1, width: 1.25, modDepth: 0.5, modRate: 0.3, lowCut: 280, highCut: 12000, shimmer: 0.8 }),
  preset('angelic-choir', 'Angelic Choir', 'Creative', 'Soft halo for pads and voices', ['shimmer', 'pad', 'choir'], 'chamber',
    { size: 0.95, decay: 4.6, damping: 0.35, preDelay: 0.05, wet: 0.36, earlyLateMix: 0.95, diffusion: 1, width: 1.25, modDepth: 0.55, modRate: 0.25, lowCut: 340, highCut: 11000, shimmer: 0.45 }),

  // === SPECIALIZED ===
  preset('drum-room', 'Drum Room', 'Specialized', 'Walls around a dry kit, keeps the punch', ['drums', 'tight', 'punchy'], 'room',
    { size: 0.4, decay: 0.45, damping: 0.35, preDelay: 0, wet: 0.24, earlyLateMix: 0.35, width: 1.15, modDepth: 0, lowCut: 160, highCut: 12000 }),
  preset('clap-plate', 'Clap Plate', 'Specialized', 'Short bright burst for claps and snares', ['drums', 'snare', 'clap'], 'plate',
    { size: 0.5, decay: 0.95, damping: 0.12, preDelay: 0.012, wet: 0.28, earlyLateMix: 0.9, diffusion: 1, width: 1.2, modDepth: 0.15, lowCut: 380, highCut: 16000 }),
  preset('vocal-booth', 'Vocal Booth', 'Specialized', 'Close walls, felt more than heard', ['vocal', 'intimate', 'close'], 'room',
    { size: 0.3, decay: 0.35, damping: 0.5, preDelay: 0, wet: 0.2, earlyLateMix: 0.3, width: 1.1, modDepth: 0.1, lowCut: 240, highCut: 10000 }),
  preset('stadium', 'Stadium', 'Specialized', 'Far walls answer late, for leads and hooks', ['arena', 'epic', 'huge'], 'hall',
    { size: 1, decay: 3.8, damping: 0.5, preDelay: 0.075, wet: 0.3, earlyLateMix: 0.7, width: 1.25, modDepth: 0.35, lowCut: 260, highCut: 9000 }),
];
