/**
 * @file keymapConfig.js
 * @description DAWG içindeki gerçekten aktif ve çalışan klavye kısayollarının merkezi tanımı (TR / EN).
 */
export const keymap = {
  transport: {
    id: 'transport',
    name: 'Çalma & Transport',
    nameEn: 'Transport & Playback',
    bindings: {
      TOGGLE_PLAY_STOP: {
        name: 'Çal / Durdur',
        nameEn: 'Play / Stop',
        default: 'Space',
      },
      PAUSE_RESUME: {
        name: 'Duraklat / Devam Et',
        nameEn: 'Pause / Resume',
        default: 'Ctrl + Space',
      },
      STOP_REWIND: {
        name: 'Durdur ve Başa Sar',
        nameEn: 'Stop & Rewind',
        default: 'Numpad 0 / Insert',
      },
    },
  },
  windows: {
    id: 'windows',
    name: 'Pencereler & Stüdyo',
    nameEn: 'Windows & Studio',
    bindings: {
      OPEN_ARRANGEMENT: {
        name: 'Aranjman Aç / Kapat',
        nameEn: 'Toggle Arrangement',
        default: 'F5',
        panelId: 'arrangement-v2',
      },
      OPEN_CHANNEL_RACK: {
        name: 'Channel Rack Aç / Kapat',
        nameEn: 'Toggle Channel Rack',
        default: 'F6',
        panelId: 'channel-rack',
      },
      OPEN_PIANO_ROLL: {
        name: 'Piano Roll Aç / Kapat',
        nameEn: 'Toggle Piano Roll',
        default: 'F7',
        panelId: 'piano-roll',
      },
      OPEN_MIXER: {
        name: 'Mikser Aç / Kapat',
        nameEn: 'Toggle Mixer',
        default: 'F9',
        panelId: 'mixer',
      },
      OPEN_AUDIO_SETTINGS: {
        name: 'Ses Ayarları',
        nameEn: 'Audio Settings',
        default: 'F10',
        panelId: 'audio-quality-settings',
      },
      OPEN_KEYBINDINGS: {
        name: 'Klavye Kısayolları',
        nameEn: 'Keyboard Shortcuts',
        default: 'F1 / ?',
        panelId: 'keybindings',
      },
    },
  },
  project: {
    id: 'project',
    name: 'Proje & Sistem',
    nameEn: 'Project & System',
    bindings: {
      SAVE_PROJECT: {
        name: 'Projeyi Kaydet',
        nameEn: 'Save Project',
        default: 'Ctrl + S',
      },
      EXPORT_AUDIO: {
        name: 'Export Al (Ses Çıktısı)',
        nameEn: 'Export Audio',
        default: 'Ctrl + E',
      },
      AUDIO_RECORDING: {
        name: 'Ses Kayıt Paneli Aç / Kapat',
        nameEn: 'Toggle Audio Recording',
        default: 'Ctrl + Alt + R',
      },
      PERF_OVERLAY: {
        name: 'Canlı Performans Monitörü',
        nameEn: 'Live Performance Monitor',
        default: 'Ctrl + Shift + M',
      },
    },
  },
  channelRack: {
    id: 'channelRack',
    name: 'Channel Rack',
    nameEn: 'Channel Rack',
    bindings: {
      RACK_SELECT: {
        name: 'Kanal Ekle / Aralık Seç',
        nameEn: 'Add Channel / Select Range',
        default: 'Ctrl / Shift + Click',
      },
      RACK_SELECT_ALL: {
        name: 'Tüm Kanalları Seç',
        nameEn: 'Select All Channels',
        default: 'Ctrl + A',
      },
      RACK_RENAME: {
        name: 'Seçili Kanalın Adını Yaz',
        nameEn: 'Rename Selected Channel',
        default: 'F2',
      },
      RACK_MOVE: {
        name: 'Seçili Kanalı Taşı / Adının Üstündeki Kanalı Taşı',
        nameEn: 'Move Selected Channel / Channel under the Pointer',
        default: 'Alt + ↑ ↓ / Shift + Wheel',
      },
      RACK_VELOCITY: {
        name: 'Vuruşun Velocity Değeri: Yukarı / Aşağı Sürükle',
        nameEn: 'Velocity of a Hit: Drag Up / Down',
        default: 'Alt + Drag',
      },
      RACK_COPY_PASTE: {
        name: 'Seçili Kanalların Notalarını Kopyala / Kes / Yapıştır',
        nameEn: 'Copy / Cut / Paste Notes of Selected Channels',
        default: 'Ctrl + C / X / V',
      },
      RACK_CLEAR: {
        name: 'Seçili Kanalların Notalarını Temizle',
        nameEn: 'Clear Notes of Selected Channels',
        default: 'Delete',
      },
    },
  },
  pianoRoll: {
    id: 'pianoRoll',
    name: 'Piano Roll & Düzenleme',
    nameEn: 'Piano Roll & Editing',
    bindings: {
      UNDO: {
        name: 'Geri Al',
        nameEn: 'Undo',
        default: 'Ctrl + Z',
      },
      REDO: {
        name: 'İleri Al',
        nameEn: 'Redo',
        default: 'Ctrl + Y',
      },
      SELECT_ALL: {
        name: 'Tüm Notaları Seç',
        nameEn: 'Select All Notes',
        default: 'Ctrl + A',
      },
      DELETE_SELECTED: {
        name: 'Seçili Nota / Klibi Sil',
        nameEn: 'Delete Selected Notes / Clips',
        default: 'Delete',
      },
      SWITCH_TOOL: {
        name: 'Önceki Araca Geç',
        nameEn: 'Switch / Previous Tool',
        default: 'Tab',
      },
      INST_AB: {
        name: 'Enstrüman A / B Karşılaştır',
        nameEn: 'Instrument A / B Compare',
        default: 'Ctrl + T',
      },
      INST_COPY_PASTE: {
        name: 'Enstrüman Ayarı Kopyala / Yapıştır',
        nameEn: 'Copy / Paste Instrument Params',
        default: 'Ctrl + C / V',
      },
    },
  },
};
