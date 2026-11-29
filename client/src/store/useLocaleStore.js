import { create } from 'zustand';

const STORAGE_KEY = 'dawg-locale-v1';

function loadInitialLocale() {
  if (typeof window === 'undefined') return 'tr';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'tr' || saved === 'en') return saved;
  } catch { /* ignore */ }
  return 'tr';
}

const DICT = {
  tr: {
    // Navigation
    'nav.media': 'Medya',
    'nav.daw': 'Stüdyo',
    'nav.projects': 'Projeler',
    'nav.admin': 'Yönetim',
    'nav.signIn': 'Giriş Yap',
    'nav.logout': 'Çıkış Yap',
    'nav.editTitle': 'Proje adını düzenle',

    // Startup & Loading
    'boot.tagline': 'Dijital Ses İşleme İstasyonu',
    'boot.description': 'Sıfır gecikmeli web stüdyosu — yerel enstrümanlar ve profesyonel efekt rafı',
    'boot.enter': 'Stüdyoya Gir',
    'boot.loading': 'Ses Motoru ve DSP Worklet Modülleri Başlatılıyor…',
    'boot.feat1': 'Düşük Gecikmeli DSP',
    'boot.feat2': 'Yerel Synth & FX Rafı',
    'boot.feat3': 'Canlı İşbirliği & Medya',

    // Welcome Screen
    'welcome.hello': 'Hoş Geldin',
    'welcome.subtitle': 'Bugün nereden başlamak istersin?',
    'welcome.mediaTitle': 'DAWG Medya',
    'welcome.mediaDesc': 'Keşfet, ilham al, paylaş. Top 10 listelerini gör, prodüktörlerle tanış ve projeleri remixle.',
    'welcome.dawTitle': 'DAWG Stüdyo',
    'welcome.dawDesc': 'Stüdyoya gir, beat üret, miksle ve projelerini kaydet. Gerçek zamanlı işbirliğiyle birlikte çalış.',
    'welcome.logout': 'Çıkış Yap',

    // Top & Main Toolbar
    'toolbar.play': 'Oynat (Space)',
    'toolbar.pause': 'Duraklat (Space)',
    'toolbar.resume': 'Devam Et (Space)',
    'toolbar.stop': 'Durdur',
    'toolbar.loopOn': 'Döngüyü Kapat',
    'toolbar.loopOff': 'Döngüyü Aç',
    'toolbar.follow': 'Oynatma Kafasını Takip Et',
    'toolbar.musicalTypingOn': 'Klavyeden Çalmayı Kapat',
    'toolbar.musicalTypingOff': 'Klavyeden Çalmayı Aç',
    'toolbar.pattern': 'Pattern',
    'toolbar.song': 'Şarkı',
    'toolbar.save': 'Projeyi Kaydet (Ctrl+S)',
    'toolbar.export': 'Ses Dışa Aktar (Ctrl+E)',
    'toolbar.presets': 'Hazır Ayar Kütüphanesi',
    'toolbar.hideLibrary': 'Kütüphaneyi Gizle',
    'toolbar.showLibrary': 'Kütüphaneyi Göster',
    'toolbar.hideCoProducer': 'Co-Producer Gizle',
    'toolbar.showCoProducer': 'Co-Producer Göster',
    'toolbar.arrangement': 'Aranjör',
    'toolbar.channelRack': 'Kanal Rafı',
    'toolbar.mixer': 'Mikser',
    'toolbar.pianoRoll': 'Piano Roll',
    'toolbar.shortcuts': 'Klavye Kısayolları',
    'toolbar.mediaPanel': 'Medya Paneli',
    'toolbar.audioQuality': 'Ses Kalitesi Ayarları',

    // Effects Rack
    'fx.noChannel': 'Seçili kanal yok',
    'fx.selectChannel': 'Efektleri görmek için bir mikser kanalı seç',
    'fx.effect': 'Efekt',
    'fx.effects': 'Efekt',
    'fx.addEffect': 'Efekt Ekle',
    'fx.search': 'Efekt ara (EQ, Reverb, Compressor…)',
    'fx.all': 'Tümü',
    'fx.noMatches': 'Eşleşen efekt bulunamadı',
    'fx.noEffects': 'Efekt yok',
    'fx.clickPlus': 'Efekt eklemek için + butonuna tıkla',
    'fx.editEffect': 'Efekti Düzenle',
    'fx.output': 'Çıkış',

    // Instrument Picker
    'picker.title': 'Enstrüman Ekle',
    'picker.search': 'Enstrüman veya hazır ses ara…',
    'picker.hint': 'Eklemek için tıkla • Ön dinleme için ▶ • Kapatmak için ESC',
    'picker.noMatch': 'Eşleşen enstrüman bulunamadı:',
    'picker.openAi': 'AI Enstrüman Panelini Aç',

    // Media Panel
    'media.badge': 'TOPLULUK & KEŞFET',
    'media.headline': 'DAWG Medya',
    'media.subline': 'Beatleri dinle, prodüktörleri takip et ve projeleri tek tıkla remixle.',
    'media.feed': 'Akış',
    'media.interactions': 'Etkileşimler',
    'media.notifications': 'Bildirimler',

    // File Browser
    'browser.title': 'Kütüphane',
    'browser.search': 'Sample veya klasör ara…',
    'browser.newFolder': 'Yeni Klasör',
    'browser.upload': 'Dosya Yükle',
    'browser.dropHint': 'Dosyaları yüklemek için buraya bırakın',
    'browser.noMatches': 'Eşleşen dosya bulunamadı',
    'browser.rename': 'Yeniden Adlandır',
    'browser.delete': 'Sil',
    'browser.move': 'Klasöre Taşı…',

    // Mixer
    'mixer.mute': 'Sustur',
    'mixer.solo': 'Solo',
    'mixer.navigate': 'Gezin',
    'mixer.remove': 'Sil',
    'mixer.add': 'Ekle',
    'mixer.addChannel': 'Kanal Ekle',
    'mixer.audioTrack': 'Ses Kanalı',
    'mixer.audioTrackDesc': 'Standart mikser kanalı',
    'mixer.busChannel': 'Bus Kanalı',
    'mixer.busChannelDesc': 'Grup / alt miks kanalı',
    'mixer.activeOnly': 'Aktif',
    'mixer.activeOnlyTitle': 'Sadece kullanılan veya efektli kanalları göster',
    'mixer.toggleFx': 'Efekt Rafını Aç/Kapat',
    'mixer.master': 'MASTER',
    'mixer.buses': 'BUSLAR',
    'mixer.tracks': 'KANALLAR',
    'mixer.closeRack': 'Rafı Kapat',

    // Channel Rack
    'rack.dropTitle': 'Yeni enstrüman için sample bırak',
    'rack.dropSub': 'Sample yeni bir kanal olarak eklenecek',
    'rack.newPattern': 'Yeni Pattern',
    'rack.new': 'Yeni',
    'rack.duplicate': 'Çoğalt',
    'rack.rename': 'Adlandır',
    'rack.delete': 'Sil',
    'rack.exportAudio': 'Ses Dışa Aktar',
  },
  en: {
    // Navigation
    'nav.media': 'Media',
    'nav.daw': 'Studio',
    'nav.projects': 'Projects',
    'nav.admin': 'Admin',
    'nav.signIn': 'Sign In',
    'nav.logout': 'Logout',
    'nav.editTitle': 'Click to edit project title',

    // Startup & Loading
    'boot.tagline': 'Digital Audio Workstation',
    'boot.description': 'Low-latency web studio — native instruments & pro FX rack in your browser',
    'boot.enter': 'Enter Studio',
    'boot.loading': 'Initializing Audio Engine & Loading DSP Worklets…',
    'boot.feat1': 'Low-Latency DSP',
    'boot.feat2': 'Native Synth & FX Rack',
    'boot.feat3': 'Live Collab & Media',

    // Welcome Screen
    'welcome.hello': 'Welcome',
    'welcome.subtitle': 'Where would you like to start today?',
    'welcome.mediaTitle': 'DAWG Media',
    'welcome.mediaDesc': 'Discover, get inspired, and share. Explore Top 10 charts, connect with producers, and remix projects.',
    'welcome.dawTitle': 'DAWG Studio',
    'welcome.dawDesc': 'Enter the studio, craft beats, mix tracks, and save sessions with real-time collaboration.',
    'welcome.logout': 'Sign Out',

    // Top & Main Toolbar
    'toolbar.play': 'Play (Space)',
    'toolbar.pause': 'Pause (Space)',
    'toolbar.resume': 'Resume (Space)',
    'toolbar.stop': 'Stop',
    'toolbar.loopOn': 'Disable Loop',
    'toolbar.loopOff': 'Enable Loop',
    'toolbar.follow': 'Follow Playhead',
    'toolbar.musicalTypingOn': 'Disable Musical Typing',
    'toolbar.musicalTypingOff': 'Enable Musical Typing',
    'toolbar.pattern': 'Pattern',
    'toolbar.song': 'Song',
    'toolbar.save': 'Save Project (Ctrl+S)',
    'toolbar.export': 'Export Audio (Ctrl+E)',
    'toolbar.presets': 'Preset Library',
    'toolbar.hideLibrary': 'Hide Library',
    'toolbar.showLibrary': 'Show Library',
    'toolbar.hideCoProducer': 'Hide Co-Producer',
    'toolbar.showCoProducer': 'Show Co-Producer',
    'toolbar.arrangement': 'Arranger',
    'toolbar.channelRack': 'Channel Rack',
    'toolbar.mixer': 'Mixer',
    'toolbar.pianoRoll': 'Piano Roll',
    'toolbar.shortcuts': 'Keyboard Shortcuts',
    'toolbar.mediaPanel': 'Media Panel',
    'toolbar.audioQuality': 'Audio Quality Settings',

    // Effects Rack
    'fx.noChannel': 'No channel selected',
    'fx.selectChannel': 'Select a mixer channel to view effects',
    'fx.effect': 'Effect',
    'fx.effects': 'Effects',
    'fx.addEffect': 'Add Effect',
    'fx.search': 'Search effects (EQ, Reverb, Compressor…)',
    'fx.all': 'All',
    'fx.noMatches': 'No matching effects',
    'fx.noEffects': 'No effects',
    'fx.clickPlus': 'Click + to add an effect',
    'fx.editEffect': 'Edit Effect',
    'fx.output': 'Output',

    // Instrument Picker
    'picker.title': 'Add Instrument',
    'picker.search': 'Search instruments or presets…',
    'picker.hint': 'Click to add • ▶ to preview • ESC to close',
    'picker.noMatch': 'No instruments found matching:',
    'picker.openAi': 'Open AI Instrument Panel',

    // Media Panel
    'media.badge': 'COMMUNITY & DISCOVER',
    'media.headline': 'DAWG Media',
    'media.subline': 'Stream beats, follow producers, and remix sessions in one click.',
    'media.feed': 'Feed',
    'media.interactions': 'Interactions',
    'media.notifications': 'Notifications',

    // File Browser
    'browser.title': 'Library',
    'browser.search': 'Search samples or folders…',
    'browser.newFolder': 'New Folder',
    'browser.upload': 'Upload Files',
    'browser.dropHint': 'Drop audio or MIDI files here to upload',
    'browser.noMatches': 'No matching files',
    'browser.rename': 'Rename',
    'browser.delete': 'Delete',
    'browser.move': 'Move to Folder…',

    // Mixer
    'mixer.mute': 'Mute',
    'mixer.solo': 'Solo',
    'mixer.navigate': 'Navigate',
    'mixer.remove': 'Remove',
    'mixer.add': 'Add',
    'mixer.addChannel': 'Add Channel',
    'mixer.audioTrack': 'Audio Track',
    'mixer.audioTrackDesc': 'Standard mixer channel',
    'mixer.busChannel': 'Bus Channel',
    'mixer.busChannelDesc': 'Group / submix channel',
    'mixer.activeOnly': 'Active',
    'mixer.activeOnlyTitle': 'Show only channels in use or with effects',
    'mixer.toggleFx': 'Toggle Effects Rack',
    'mixer.master': 'MASTER',
    'mixer.buses': 'BUSES',
    'mixer.tracks': 'TRACKS',
    'mixer.closeRack': 'Close Rack',

    // Channel Rack
    'rack.dropTitle': 'Drop sample to create new instrument',
    'rack.dropSub': 'Sample will be added as a new channel',
    'rack.newPattern': 'New Pattern',
    'rack.new': 'New',
    'rack.duplicate': 'Duplicate',
    'rack.rename': 'Rename',
    'rack.delete': 'Delete',
    'rack.exportAudio': 'Export Audio',
  },
};

export const useLocaleStore = create((set, get) => ({
  locale: loadInitialLocale(),
  setLocale: (next) => {
    if (next !== 'tr' && next !== 'en') return;
    if (typeof window !== 'undefined') {
      document.documentElement.lang = next;
      try { window.localStorage.setItem(STORAGE_KEY, next); } catch { /* ignore */ }
    }
    set({ locale: next });
  },
  toggleLocale: () => {
    const next = get().locale === 'tr' ? 'en' : 'tr';
    get().setLocale(next);
  },
}));

export function useLocale() {
  const locale = useLocaleStore((s) => s.locale);
  const setLocale = useLocaleStore((s) => s.setLocale);
  const toggleLocale = useLocaleStore((s) => s.toggleLocale);
  const t = (key) => DICT[locale]?.[key] ?? DICT.en[key] ?? key;
  return { locale, setLocale, toggleLocale, t };
}
