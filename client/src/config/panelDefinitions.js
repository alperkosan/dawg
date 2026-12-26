// Pencere başlıkları ve ölçüleri. Bileşen içermez: pencere deposu bunu yükler, bileşenler de depoyu.
export const panelDefinitions = {
  'arrangement-v2': {
    title: 'Arrangement',
    initialSize: { width: 1200, height: 700 },
    initialPos: { x: 10, y: 5 },
    minSize: { width: 800, height: 500 },
    isFullscreen: true, // Fullscreen mode for arrangement panel
    frameless: true, // its tools stand in the title bar
  },
  'channel-rack': {
    title: 'Channel Rack',
    initialSize: { width: 900, height: 400 },
    initialPos: { x: 30, y: 20 },
    minSize: { width: 600, height: 250 },
  },
  'mixer': {
    title: 'Mixer',
    initialSize: { width: 1200, height: 750 },
    initialPos: { x: 50, y: 60 },
    minSize: { width: 900, height: 600 },
    frameless: true, // its tools stand in the title bar
  },
  'sample-editor': {
    title: 'Sample Editor',
    // YENİ: Varsayılan yüksekliği azalttık (~%40 değil ama makul bir seviyeye çektik)
    initialSize: { width: 800, height: 595 },
    initialPos: { x: 50, y: 60 },
    // YENİ: Artık daha fazla küçültülebilir
    minSize: { width: 550, height: 595 },
    // YENİ: Yeniden boyutlandırma kilidi kaldırıldı!
    // disableResizing: true, <-- BU SATIRI SİLDİK
  },
  'piano-roll': {
    title: 'Piano Roll',
    initialSize: { width: 900, height: 560 },
    initialPos: { x: 60, y: 80 },
    minSize: { width: 600, height: 430 },
    frameless: true, // its tools stand in the title bar
  },
  'file-browser': {
    title: 'File Browser',
    initialSize: { width: 400, height: 600 },
    initialPos: { x: 40, y: 40 },
    minSize: { width: 300, height: 400 },
  },
  'keybindings': {
    title: 'Klavye Kısayolları',
    initialSize: { width: 500, height: 600 },
    initialPos: { x: 70, y: 100 },
    minSize: { width: 350, height: 400 },
  },
  'theme-editor': {
    title: 'Tema Editörü',
    initialSize: { width: 680, height: 580 },
    initialPos: { x: 80, y: 100 },
    minSize: { width: 520, height: 460 },
  },
  'instrument-editor': {
    title: 'Instrument',
    initialSize: { width: 980, height: 690 },
    initialPos: { x: 90, y: 40 },
    minSize: { width: 940, height: 620 },
    fitsPhone: true, // rearranges itself instead of running off a small screen
    frameless: true, // draws its own header, like the plugins
  },
  'instrument-editor-forgesynth': {
    title: 'ForgeSynth v1',
    initialSize: { width: 600, height: 280 },
    initialPos: { x: 80, y: 90 },
    minSize: { width: 500, height: 250 },
  },
  'audio-quality-settings': {
    title: 'Ses Ayarları',
    initialSize: { width: 760, height: 640 },
    initialPos: { x: 100, y: 50 },
    minSize: { width: 580, height: 480 },
  },
  'ai-instrument': {
    title: 'AI Instrument Generator',
    initialSize: { width: 600, height: 800 },
    initialPos: { x: 120, y: 140 },
    minSize: { width: 500, height: 600 },
  },
  'media-panel': {
    title: 'Media',
    initialSize: { width: 1000, height: 700 },
    initialPos: { x: 140, y: 160 },
    minSize: { width: 800, height: 500 },
  },
};

// Panels that also have a button in the header: same icon and same name in both places
const NAMES = {
  'arrangement-v2': ['arrangement', 'toolbar.arrangement'],
  'channel-rack': ['channel-rack', 'toolbar.channelRack'],
  'piano-roll': ['piano-roll', 'toolbar.pianoRoll'],
  'mixer': ['mixer', 'toolbar.mixer'],
  'media-panel': ['media-panel', 'dock.media-panel'],
  'theme-editor': ['theme-editor', 'header.theme'],
  'keybindings': ['keybindings', 'header.shortcuts'],
  'audio-quality-settings': ['settings', 'header.audio'],
  'file-browser': ['library', 'dock.library'],
  'sample-editor': ['sample-editor'],
};

export const panelIcon = (id) => NAMES[id]?.[0] || 'instrument';
/** Name in the current language. The piano roll keeps its own title: it names the instrument. */
export const panelTitle = (panel, t) => {
  const key = NAMES[panel.id]?.[1];
  return key && panel.title === panelDefinitions[panel.id]?.title ? t(key) : panel.title;
};
