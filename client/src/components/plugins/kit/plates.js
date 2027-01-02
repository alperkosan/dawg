/**
 * Faceplate paints. One flat enamel colour per plugin; related plugins sit close together.
 * `job` groups the effects by what they are for, `find` holds other words people search with;
 * what an effect is and does in words is in the locale store (`fxkind.*`, `fxdoes.*`).
 * `added` is the day a new one came, see useNewItems.
 * `dark: true` plates carry bone lettering, all others carry ink.
 */
export const INK = '#16130F';
export const BONE = '#F2EFEA';
export const HIT = '#E5492E'; // the dog's eye: only ever shows what the plugin is doing to the sound
export const SCREEN = '#171512'; // --screen in kit.css; as light as the ground of the dark themes, not black
export const SCREEN_SIDE = '#24201C'; // a second picture beside the main one

/** The order of a chain that is built from nothing, and of the picker. */
export const JOBS = ['level', 'tone', 'texture', 'space', 'motion', 'meter'];

export const PLATES = {
  Compressor: { name: 'Pressure', job: 'level', find: 'sıkıştırma dinamik', paint: '#6E97BF' },
  MakeRoom: { name: 'Dalgakıran', added: '2026-12-26', job: 'level', find: 'dalgakiran breakwater yer aç yer ac kick bas bass 808 sidechain yan zincir duck ducking room make faz phase çakışma', paint: '#D2502E' },
  Limiter: { name: 'Limiter', job: 'level', find: 'brickwall tavan ceiling true peak yükselt loud lufs master', paint: '#43203F', dark: true },
  DeEsser: { name: 'De-esser', added: '2026-12-30', job: 'level', find: 'deesser desser sibilance s ş z ıslık tıslama cızırtı vokal vocal ses harsh', paint: '#C7D3B4' },
  Gate: { name: 'Gate', added: '2027-01-02', job: 'level', find: 'noise gate expander kapı gürültü sızıntı bleed sessizlik hiss hum sidechain trance', paint: '#8FA38B' },
  Multiband: { name: 'Multiband', added: '2027-01-02', job: 'level', find: 'çok bantlı cok bantli multiband compressor kompresör crossover master', paint: '#5E7F9C' },
  TransientDesigner: { name: 'Transient', job: 'level', find: 'snap atak attack punch vuruş kuyruk tail sustain sert yumuşak', paint: '#BBD0D6' },
  Maximizer: { name: 'Apex', job: 'level', find: 'loudness gürlük master', paint: '#CBA64F' },
  Imager: { name: 'Horizon', job: 'space', find: 'stereo wide imager geniş', paint: '#DCC99E' },
  OTT: { name: 'Hyperdrive', job: 'level', find: 'multiband çok bantlı upward', paint: '#E2B62B' },
  MultiBandEQ: { name: 'Prism', job: 'tone', find: 'ekolayzer equalizer frekans', paint: '#E4DED0' },
  TidalFilter: { name: 'Tidal', job: 'tone', find: 'filter cutoff low pass high pass wah', paint: '#5DA59E' },
  BassEnhancer808: { name: 'Subforge', job: 'tone', find: 'bass bas enhancer', paint: '#26231F', dark: true },
  Saturator: { name: 'Ember', job: 'texture', find: 'satürasyon distortion tüp tube bant tape', paint: '#CC8250' },
  Pedalboard: { name: 'Pedalboard', added: '2027-01-01', job: 'texture', find: 'gitar guitar amp amfi pedal stompbox overdrive distortion fuzz wah chorus phaser tremolo spring kabin cabinet rig', paint: '#332B25', dark: true },
  Clipper: { name: 'Shear', job: 'level', find: 'kırpma soft hard', paint: '#ABADA8' },
  ArcadeCrusher: { name: 'Bitforge', job: 'texture', find: 'lofi bit crush', paint: '#B3BE86' },
  Vinyl: { name: 'Crate', added: '2026-12-25', job: 'texture', find: 'vinyl plak pikap lofi lo-fi toz dust crackle çıtırtı cızırtı eski old record', paint: '#6A4406', dark: true },
  Bugu: { name: 'Buğu', added: '2026-12-26', job: 'space', find: 'melodi melody pus sis mist fog lofi uzak distance hazır sound pencere window nefes breath', paint: '#2E2738', dark: true },
  ModernReverb: { name: 'Reverb', job: 'space', find: 'aether oda salon hall room', paint: '#8E92B8' },
  ModernDelay: { name: 'Delay', job: 'space', find: 'eko echo yankı tekrar chrono', paint: '#6F5443', dark: true },
  StardustChorus: { name: 'Stardust', job: 'motion', find: 'koro', paint: '#DBA5A2' },
  VortexPhaser: { name: 'Vortex', job: 'motion', find: 'faz', paint: '#6B4560', dark: true },
  OrbitPanner: { name: 'Orbit', job: 'motion', find: 'panner tremolo', paint: '#A6CBB3' },
  HalfTime: { name: 'Halftime', job: 'motion', find: 'yarım hız slow yavaş', paint: '#2E584C', dark: true },
  Scratcher: { name: 'Scratcher', job: 'motion', find: 'scratch DJ pikap plak vinyl turntable crossfader fren transformer', paint: '#B44835', dark: true },
  RhythmFX: { name: 'Pulse', job: 'motion', find: 'kesik tekrar glitch', paint: '#C9CF62' },
  Spectrum: { name: 'Spectrum', added: '2027-01-02', job: 'meter', find: 'analizör analyzer analyser frekans frequency fft span eq nota note çınlama ringing', paint: '#C8D0CC' },
  Spectrogram: { name: 'Spectrogram', added: '2027-01-02', job: 'meter', find: 'sonogram waterfall şelale frekans zaman nota note analizör analyzer', paint: '#B9C4C6' },
  Loudness: { name: 'Loudness', added: '2027-01-02', job: 'meter', find: 'lufs lkfs rms true peak dbtp lra plr psr ebu r128 gürlük ses yüksekliği master meter ölçer', paint: '#CFCDBF' },
  StereoField: { name: 'Stereo field', added: '2027-01-02', job: 'meter', find: 'vectorscope goniometer korelasyon correlation faz phase mono genişlik width ölçer', paint: '#C6C3CF' },
  Scope: { name: 'Scope', added: '2027-01-02', job: 'meter', find: 'osiloskop oscilloscope dalga wave faz phase', paint: '#BFCBBE' },
  PitchShifter: { name: 'Formant', job: 'motion', find: 'perde formant oktav octave', paint: '#AD9CCB' },
};

export const getPlate = (type) => PLATES[type] || { name: type, job: '', find: '', paint: '#ABADA8' };
