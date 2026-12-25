/**
 * Faceplate paints. One flat enamel colour per plugin; related plugins sit close together.
 * `dark: true` plates carry bone lettering, all others carry ink.
 */
export const INK = '#16130F';
export const BONE = '#F2EFEA';
export const HIT = '#E5492E'; // the dog's eye: only ever shows what the plugin is doing to the sound
export const SCREEN = '#110F0D';

export const PLATES = {
  Compressor: { name: 'Pressure', does: 'Compressor', paint: '#6E97BF' },
  Limiter: { name: 'Brickwall', does: 'True-peak limiter', paint: '#93A7B1' },
  TransientDesigner: { name: 'Snap', does: 'Transient shaper', paint: '#BBD0D6' },
  Maximizer: { name: 'Apex', does: 'Loudness maximizer', paint: '#CBA64F' },
  Imager: { name: 'Horizon', does: 'Stereo width', paint: '#DCC99E' },
  OTT: { name: 'Hyperdrive', does: 'Multiband up/down compressor', paint: '#E2B62B' },
  MultiBandEQ: { name: 'Prism', does: 'Equalizer', paint: '#E4DED0' },
  TidalFilter: { name: 'Tidal', does: 'Filter with movement', paint: '#5DA59E' },
  BassEnhancer808: { name: 'Subforge', does: '808 and sub bass', paint: '#26231F', dark: true },
  Saturator: { name: 'Ember', does: 'Tube and tape saturation', paint: '#CC8250' },
  Clipper: { name: 'Shear', does: 'Peak clipper', paint: '#ABADA8' },
  ArcadeCrusher: { name: 'Bitforge', does: 'Bit and rate crusher', paint: '#B3BE86' },
  Vinyl: { name: 'Crate', does: 'Old record, dust and drift', paint: '#3D4B5C', dark: true },
  ModernReverb: { name: 'Aether', does: 'Reverb', paint: '#8E92B8' },
  ModernDelay: { name: 'Chrono', does: 'Delay', paint: '#6F5443', dark: true },
  StardustChorus: { name: 'Stardust', does: 'Chorus', paint: '#DBA5A2' },
  VortexPhaser: { name: 'Vortex', does: 'Phaser', paint: '#6B4560', dark: true },
  OrbitPanner: { name: 'Orbit', does: 'Auto pan', paint: '#A6CBB3' },
  HalfTime: { name: 'Halftime', does: 'Half-speed', paint: '#2E584C', dark: true },
  RhythmFX: { name: 'Pulse', does: 'Step gate and stutter', paint: '#C9CF62' },
  PitchShifter: { name: 'Formant', does: 'Pitch and formant', paint: '#AD9CCB' },
};

export const getPlate = (type) => PLATES[type] || { name: type, does: '', paint: '#ABADA8' };
