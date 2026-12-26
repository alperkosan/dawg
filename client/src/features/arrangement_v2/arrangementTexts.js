import { useLocaleStore } from '@/store/useLocaleStore';

const num = (value) => String(Math.round(value * 100) / 100);
const trNum = (value) => num(value).replace('.', ',');
const signed = (value) => `${value > 0 ? '+' : ''}${value.toFixed(1)}`;
/** Whole bars are named as bars, anything else in beats. */
const wholeBars = (beats) => (beats >= 4 && Math.abs(beats / 4 - Math.round(beats / 4)) < 0.01 ? Math.round(beats / 4) : 0);

const trSpan = (beats) => (wholeBars(beats) ? `${wholeBars(beats)} ölçü` : `${trNum(beats)} vuruş`);
const enCount = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const enSpan = (beats) => (wholeBars(beats) ? enCount(wholeBars(beats), 'bar') : enCount(num(beats) === '1' ? 1 : num(beats), 'beat'));

// Names the user gave (clips, tracks, markers) go through untouched
export const ARRANGEMENT_TEXTS = {
  tr: {
    span: trSpan,
    colors: {
      '#4ecdc4': 'Turkuaz', '#8b5cf6': 'Mor', '#3b82f6': 'Mavi', '#06b6d4': 'Camgöbeği', '#22c55e': 'Yeşil',
      '#eab308': 'Sarı', '#f59e0b': 'Kehribar', '#f97316': 'Turuncu', '#ef4444': 'Kırmızı', '#ec4899': 'Pembe',
    },
    mute: 'Sustur', unmute: 'Sesi aç', duplicate: 'Çoğalt', remove: 'Sil', makeUnique: 'Tekil yap',
    toAudio: 'Sese çevir', toPattern: "Pattern'e döndür", rendering: 'Çevriliyor…',
    tools: { select: 'Seç', draw: 'Çiz', split: 'Böl', delete: 'Sil' },
    snapSizes: [[0.125, '1/32'], [0.25, '1/16'], [0.5, '1/8'], [1, '1/4 (vuruş)'], [2, '1/2'], [4, '1 ölçü'], [8, '2 ölçü']],
    toolbar: {
      hints: {
        select: '',
        draw: 'tıkla yerleştir, sürükle boyunu belirle, tuşu basılı tut geçici kullan',
        split: 'tıkla böl, Shift+tık aralığı kes, tuşu basılı tut geçici kullan',
        delete: 'tıkla sil, ya da her araçta sağ tuşla sürükleyerek sil',
      },
      hideBrowser: 'Klip listesini gizle (B)', showBrowser: 'Klip listesini göster (B)',
      undo: 'Geri al (Ctrl+Z)', redo: 'İleri al (Ctrl+Shift+Z)',
      marker: 'Çalma çizgisine işaret koy (Shift+M)', loop: 'Çalma çizgisinden 4 ölçülük döngü kur (L)',
      snap: 'Izgara', snapHint: 'Izgaraya oturt (G)',
      heightHint: 'Kanal yüksekliği (Ctrl+Shift+tekerlek)', shorter: 'Kanalları alçalt', taller: 'Kanalları yükselt', height: 'Kanal yüksekliği',
      zoomOut: 'Uzaklaştır (Ctrl+-)', zoomIn: 'Yakınlaştır (Ctrl++)', zoom: 'Yakınlık', zoomReset: 'Yakınlaştırmayı sıfırla (Ctrl+0)',
      fit: 'Parçayı sığdır (F)',
    },
    minimap: 'Parçanın tamamı: gitmek için tıkla ya da sürükle',
    corner: { browser: 'Klipler', browserHint: 'Sürükle ya da çift tıkla', tracks: 'Kanallar', addShort: '+ Kanal', add: 'Kanal ekle' },
    browser: {
      patterns: 'Pattern', audio: 'Ses', findPattern: 'Pattern ara…', findAudio: 'Ses ara…', create: 'Yeni pattern',
      insertHint: 'Aranjmana sürükle ya da çift tıkla, çalma çizgisine gelsin',
      patternInfo: (notes, beats) => `${notes} nota, ${trSpan(beats)}`,
      renderHint: "Pattern'i sese çevir (Shift+tık: ayarlar)",
      kinds: { frozen: 'sese çevrildi', stem: 'stem', bounce: 'bounce', 'used-in-project': 'eklenen ses' },
      empty: 'Henüz ses yok', emptyHint: "Kütüphaneden ses sürükle ya da bir pattern'i sese çevir",
      noMatch: 'Eşleşen yok',
    },
    track: {
      color: 'Rengi değiştirmek için tıkla', rename: (name) => `${name}: adını değiştirmek için çift tıkla`,
      toPatterns: "Kanalı pattern'lere döndür", toAudio: 'Kanalı ses klibine çevir (Shift+tık: ayarlar)',
      duplicate: 'Kanalı klipleriyle çoğalt', remove: 'Kanalı sil', reorder: 'Sırasını değiştirmek için sürükle',
      mute: 'Kanalı sustur', unmute: 'Kanalın sesini aç', solo: 'Yalnız bu kanalı dinle', unsolo: 'Soloyu kapat',
      lock: 'Kanalı kilitle', unlock: 'Kanalın kilidini aç', volume: 'Ses', pan: 'Pan',
    },
    inspector: {
      tracks: () => 'kanal', clips: () => 'klip', bars: () => 'ölçü', tool: 'Araç',
      hints: [[['1-4'], 'Araçlar'], [['Esc'], 'Seç'], [['Ctrl+Alt+C'], 'Sese çevir'], [['G', '[ ]'], 'Izgara'], [['Alt+sürükle'], 'Kopyala'], [['Sağ sürükle'], 'Sil']],
      selected: (n) => `${n} klip`, muteHint: 'Sustur ya da sesi aç (M)', duplicateHint: 'Çoğalt (Ctrl+D)', removeHint: 'Sil (Del)',
      join: 'Birleştir', joinHint: 'Seçili klipleri tek ses klibinde birleştir (Shift+tık ya da Ctrl+Alt+C: ayarlar)',
      pattern: 'Pattern', audio: 'Ses', frozen: '❄ Ses', renameHint: 'Klibin adını değiştir (F2)',
      start: 'Yer', startHint: 'Başlangıç (ölçü:vuruş)', duration: 'Süre', durationHint: 'Klibin süresi',
      gain: 'Gain', gainHint: 'Klibin ses düzeyi (dB)',
      uniqueHint: "Pattern'in kopyasını çıkarır, değişiklikler yalnız bu klibi etkiler (U)",
      toPatternHint: "Sese çevrilmeden önceki pattern'i geri getir",
      toAudioHint: 'Ses klibine çevir, işlemci rahatlasın (Shift+tık ya da Ctrl+Alt+C: ayarlar)',
      openSample: 'Sesi düzenle', openSampleHint: 'Ses editöründe aç', openNotes: 'Piano Roll', openNotesHint: "Notaları Piano Roll'da düzenle",
    },
    menu: {
      copy: 'Kopyala', cut: 'Kes', paste: 'Yapıştır', join: 'Tek ses klibinde birleştir', options: 'Sese çevirme ayarları…',
      openNotes: "Piano Roll'da düzenle", openSample: 'Sesi düzenle', doubleClick: 'Çift tık', rename: 'Yeniden adlandır', color: 'Renk',
      selected: (n) => `${n} klip seçili`,
    },
    render: {
      title: 'Ses klibine çevir', close: 'Kapat (Esc)', cancel: 'Vazgeç',
      tail: 'Sesin kuyruğu',
      tails: { leave: ['Koru', 'Yankı sönene kadar çalar'], cut: ['Kes', 'Klip bitince biter'], wrap: ['Başa sar', 'Kesintisiz döngü için'] },
      placement: 'Yerleşim', replace: 'Kliplerin yerine koy', newTrack: 'Klipleri sustur, yeni kanala koy',
      range: 'Başlangıç', fromClip: 'İlk klipten', fromSong: 'Parçanın başından',
      sound: 'Efektler',
      trackFx: 'Kanal efektleri işlensin', trackFxHint: 'Mikserdeki efektler sese katılır, işlemci rahatlar',
      masterFx: 'Master efektleri işlensin', masterFxHint: 'Kapalı kalması iyi olur, yoksa master efektleri iki kez duyulur',
      everywhere: 'Aranjmandaki bütün kopyalar değişsin', everywhereHint: "Bu pattern'in her klibi ses olur, sonra geri döndürebilirsin",
      progress: (percent) => `Sese çevriliyor… %${percent}`,
      // Panel: titles and subtitles handed to the dialog
      clipTitle: (name) => `Ses klibine çevir: ${name}`, clipsTitle: (n) => `${n} klibi tek ses klibinde birleştir`,
      trackTitle: (name) => `Kanalı ses klibine çevir: ${name}`, patternTitle: (name) => `Pattern'i sese çevir: ${name}`,
      clipSub: 'Aynı duyulur, işlemciyi yormaz. Sonradan geri döndürebilirsin.',
      trackSub: (n) => `Çalan ${n} klip tek ses klibi olur`, patternSub: 'Klip listesinde Ses sekmesine eklenir',
      failed: 'Sese çevirirken bir hata oldu',
    },
    sample: {
      title: 'Ses editörü', close: 'Kapat', name: 'Ad', channel: 'Mikser kanalı', inherit: 'Kanal ayarını kullan', volume: 'Ses düzeyi', pan: 'Pan',
      rate: 'Çalma hızı', fadeIn: 'Açılış', fadeOut: 'Kapanış', gain: 'Gain', cancel: 'Vazgeç', save: 'Kaydet',
    },
    marker: {
      title: (at) => `İşaret ${at}`, unnamed: 'İşaret', close: 'Kapat', name: 'İşaretin adı…', jump: 'Buraya git', remove: 'Sil',
    },
    // Drawn on the canvas
    canvas: {
      loading: 'Yükleniyor…', muted: 'Sessiz', frozen: '❄ Ses', emptyPattern: 'Boş pattern', clip: 'Klip', audioClip: 'Ses klibi', pattern: 'Pattern',
      marquee: (mode, n, beats) => [{ add: '+ Ekle', toggle: '± Değiştir' }[mode], n ? `${n} klip` : 'Seç', beats >= 0.25 && trSpan(beats)].filter(Boolean).join(', '),
      clone: (at) => `+ Kopya ${at}`, moving: (n, at) => `${n} klip, ${at}`, stamp: (beats, at) => `+ ${trSpan(beats)}, ${at}`, drop: (name, at) => `${name}, ${at}`,
      fades: (fadeIn, fadeOut) => [fadeIn > 0.01 && `Açılış ${trNum(fadeIn)} vuruş`, fadeOut > 0.01 && `Kapanış ${trNum(fadeOut)} vuruş`].filter(Boolean).join(', ') || 'Geçiş yok',
      fadeIn: (beats) => (beats > 0.01 ? `Açılış ${trNum(beats)} vuruş, çift tık sıfırlar` : 'Açılış için sürükle'),
      fadeOut: (beats) => (beats > 0.01 ? `Kapanış ${trNum(beats)} vuruş, çift tık sıfırlar` : 'Kapanış için sürükle'),
      gain: (db) => `Gain ${signed(db).replace('.', ',')} dB`, split: (at) => `✂ Böl ${at}`, cutRange: (n) => `✂ Aralığı kes, ${n} klip`,
    },
    hud: {
      rendering: 'Sese çevriliyor…', renderingOne: (name) => `${name} sese çevriliyor…`,
      rendered: (name, beats) => `${name} sese çevrildi (${trSpan(beats)}), geri döndürebilirsin`,
      renderedPattern: (name, beats) => `${name} Ses sekmesine eklendi (${trSpan(beats)})`,
      renderFailed: (why) => `Sese çevrilemedi: ${why}`,
      noActiveClips: 'Bu kanalda çalan klip yok', allMuted: 'Seçili kliplerin hepsi susturulmuş', pickFirst: 'Önce bir klip ya da kanal seç',
      restored: (n) => `${n} klip pattern'e döndü`, nothingToRestore: 'Geri dönecek pattern bulunamadı',
      locked: (name) => `${name} kilitli`, placed: (name, bar) => `${name}, ${bar}. ölçü`, fit: 'Parça sığdırıldı',
      tool: (name) => `Araç: ${name}`, selectionCleared: 'Seçim kaldırıldı', hand: 'Kaydırma (H basılı)', sweep: 'Sürükleyerek sil',
      copied: (n) => `${n} klip kopyalandı`, cut: (n) => `${n} klip kesildi`, pasted: (n) => `${n} klip yapıştırıldı`,
      duplicated: (n) => `${n} klip çoğaltıldı`, removed: (n) => `${n} klip silindi`, selectedAll: 'Bütün klipler seçildi',
      undo: 'Geri alındı', redo: 'İleri alındı', browserHidden: 'Klip listesi gizlendi (B)', browserShown: 'Klip listesi açıldı (B)',
      snapOn: 'Izgara açık (G)', snapOff: 'Izgara kapalı (G)', grid: (size) => `Izgara: ${size}`,
      unique: (name) => `Tekil: ${name}`, uniqueDone: 'Klip tekil yapıldı', marker: (label) => `İşaret: ${label}`, markerAdded: 'İşaret kondu',
      height: (percent) => `Kanal yüksekliği: %${percent}`, zoom: (percent) => `Yakınlık: %${percent}`, muteToggled: 'Susturma değişti (M)',
      loopFromSelection: 'Döngü seçime kuruldu (L)', loopAdded: '4 ölçülük döngü kuruldu (L)', inserted: (name) => `${name} eklendi`,
    },
  },
  en: {
    span: enSpan,
    colors: {
      '#4ecdc4': 'Teal', '#8b5cf6': 'Purple', '#3b82f6': 'Blue', '#06b6d4': 'Cyan', '#22c55e': 'Green',
      '#eab308': 'Yellow', '#f59e0b': 'Amber', '#f97316': 'Orange', '#ef4444': 'Red', '#ec4899': 'Pink',
    },
    mute: 'Mute', unmute: 'Unmute', duplicate: 'Duplicate', remove: 'Delete', makeUnique: 'Make unique',
    toAudio: 'Turn into audio', toPattern: 'Back to pattern', rendering: 'Rendering…',
    tools: { select: 'Select', draw: 'Draw', split: 'Split', delete: 'Delete' },
    snapSizes: [[0.125, '1/32'], [0.25, '1/16'], [0.5, '1/8'], [1, '1/4 (beat)'], [2, '1/2'], [4, '1 bar'], [8, '2 bars']],
    toolbar: {
      hints: {
        select: '',
        draw: 'click to place, drag to set the length, hold the key to use it briefly',
        split: 'click to cut, Shift+click cuts a range, hold the key to use it briefly',
        delete: 'click to delete, or drag with the right button in any tool',
      },
      hideBrowser: 'Hide the clip browser (B)', showBrowser: 'Show the clip browser (B)',
      undo: 'Undo (Ctrl+Z)', redo: 'Redo (Ctrl+Shift+Z)',
      marker: 'Add a marker at the playhead (Shift+M)', loop: 'Add a 4 bar loop at the playhead (L)',
      snap: 'Snap', snapHint: 'Snap to the grid (G)',
      heightHint: 'Track height (Ctrl+Shift+wheel)', shorter: 'Make tracks shorter', taller: 'Make tracks taller', height: 'Track height',
      zoomOut: 'Zoom out (Ctrl+-)', zoomIn: 'Zoom in (Ctrl++)', zoom: 'Zoom', zoomReset: 'Reset zoom (Ctrl+0)',
      fit: 'Fit the song to view (F)',
    },
    minimap: 'The whole song: click or drag to go there',
    corner: { browser: 'Clip browser', browserHint: 'Drag or double-click', tracks: 'Tracks', addShort: '+ Track', add: 'Add track' },
    browser: {
      patterns: 'Patterns', audio: 'Audio', findPattern: 'Find a pattern…', findAudio: 'Find audio…', create: 'New pattern',
      insertHint: 'Drag to the arrangement, or double-click to place it at the playhead',
      patternInfo: (notes, beats) => `${enCount(notes, 'note')}, ${enSpan(beats)}`,
      renderHint: 'Turn the pattern into audio (Shift+click: options)',
      kinds: { frozen: 'rendered', stem: 'stem', bounce: 'bounce', 'used-in-project': 'added audio' },
      empty: 'No audio yet', emptyHint: 'Drag audio from the library or turn a pattern into audio',
      noMatch: 'No match',
    },
    track: {
      color: 'Click to change the color', rename: (name) => `${name}: double-click to rename`,
      toPatterns: 'Turn the track back into patterns', toAudio: 'Turn the track into an audio clip (Shift+click: options)',
      duplicate: 'Duplicate the track with its clips', remove: 'Delete the track', reorder: 'Drag to reorder',
      mute: 'Mute the track', unmute: 'Unmute the track', solo: 'Hear only this track', unsolo: 'Turn solo off',
      lock: 'Lock the track', unlock: 'Unlock the track', volume: 'Vol', pan: 'Pan',
    },
    inspector: {
      tracks: (n) => (n === 1 ? 'track' : 'tracks'), clips: (n) => (n === 1 ? 'clip' : 'clips'), bars: (n) => (n === 1 ? 'bar' : 'bars'), tool: 'Tool',
      hints: [[['1-4'], 'Tools'], [['Esc'], 'Select'], [['Ctrl+Alt+C'], 'Turn into audio'], [['G', '[ ]'], 'Grid'], [['Alt+drag'], 'Copy'], [['Right-drag'], 'Delete']],
      selected: (n) => enCount(n, 'clip'), muteHint: 'Mute or unmute (M)', duplicateHint: 'Duplicate (Ctrl+D)', removeHint: 'Delete (Del)',
      join: 'Join', joinHint: 'Join the selected clips into one audio clip (Shift+click or Ctrl+Alt+C: options)',
      pattern: 'Pattern', audio: 'Audio', frozen: '❄ Audio', renameHint: 'Rename the clip (F2)',
      start: 'At', startHint: 'Start (bar:beat)', duration: 'Length', durationHint: 'Length of the clip',
      gain: 'Gain', gainHint: 'Level of the clip (dB)',
      uniqueHint: 'Copies the pattern, so changes affect only this clip (U)',
      toPatternHint: 'Bring back the pattern it was made from',
      toAudioHint: 'Turn into an audio clip to save CPU (Shift+click or Ctrl+Alt+C: options)',
      openSample: 'Edit sample', openSampleHint: 'Open in the sample editor', openNotes: 'Piano Roll', openNotesHint: 'Edit the notes in the Piano Roll',
    },
    menu: {
      copy: 'Copy', cut: 'Cut', paste: 'Paste', join: 'Join into one audio clip', options: 'Turn into audio, options…',
      openNotes: 'Edit in Piano Roll', openSample: 'Edit sample', doubleClick: 'Double-click', rename: 'Rename', color: 'Color',
      selected: (n) => `${enCount(n, 'clip')} selected`,
    },
    render: {
      title: 'Turn into an audio clip', close: 'Close (Esc)', cancel: 'Cancel',
      tail: 'Tail of the sound',
      tails: { leave: ['Keep', 'Plays until the echo fades'], cut: ['Cut', 'Ends with the clip'], wrap: ['Wrap to start', 'For a seamless loop'] },
      placement: 'Placement', replace: 'Replace the clips', newTrack: 'Mute the clips, use a new track',
      range: 'Start', fromClip: 'From the first clip', fromSong: 'From the start of the song',
      sound: 'Effects',
      trackFx: 'Include channel effects', trackFxHint: 'The mixer effects become part of the sound, which saves CPU',
      masterFx: 'Include master effects', masterFxHint: 'Best left off, otherwise the master effects are heard twice',
      everywhere: 'Replace every copy in the arrangement', everywhereHint: 'Every clip of this pattern becomes audio, you can turn them back later',
      progress: (percent) => `Rendering… ${percent}%`,
      clipTitle: (name) => `Turn into an audio clip: ${name}`, clipsTitle: (n) => `Join ${enCount(n, 'clip')} into one audio clip`,
      trackTitle: (name) => `Turn the track into an audio clip: ${name}`, patternTitle: (name) => `Turn the pattern into audio: ${name}`,
      clipSub: 'Sounds the same and saves CPU. You can turn it back later.',
      trackSub: (n) => `${enCount(n, 'active clip')} become${n === 1 ? 's' : ''} one audio clip`, patternSub: 'Goes to the Audio tab of the clip browser',
      failed: 'Something went wrong while rendering',
    },
    sample: {
      title: 'Sample editor', close: 'Close', name: 'Name', channel: 'Mixer channel', inherit: 'Use the track setting', volume: 'Volume', pan: 'Pan',
      rate: 'Playback speed', fadeIn: 'Fade in', fadeOut: 'Fade out', gain: 'Gain', cancel: 'Cancel', save: 'Save',
    },
    marker: {
      title: (at) => `Marker ${at}`, unnamed: 'Marker', close: 'Close', name: 'Marker name…', jump: 'Go here', remove: 'Delete',
    },
    canvas: {
      loading: 'Loading…', muted: 'Muted', frozen: '❄ Audio', emptyPattern: 'Empty pattern', clip: 'Clip', audioClip: 'Audio clip', pattern: 'Pattern',
      marquee: (mode, n, beats) => [{ add: '+ Add', toggle: '± Toggle' }[mode], n ? enCount(n, 'clip') : 'Select', beats >= 0.25 && enSpan(beats)].filter(Boolean).join(', '),
      clone: (at) => `+ Copy ${at}`, moving: (n, at) => `${enCount(n, 'clip')}, ${at}`, stamp: (beats, at) => `+ ${enSpan(beats)}, ${at}`, drop: (name, at) => `${name}, ${at}`,
      fades: (fadeIn, fadeOut) => [fadeIn > 0.01 && `Fade in ${enSpan(fadeIn)}`, fadeOut > 0.01 && `Fade out ${enSpan(fadeOut)}`].filter(Boolean).join(', ') || 'No fade',
      fadeIn: (beats) => (beats > 0.01 ? `Fade in ${enSpan(beats)}, double-click resets` : 'Drag to fade in'),
      fadeOut: (beats) => (beats > 0.01 ? `Fade out ${enSpan(beats)}, double-click resets` : 'Drag to fade out'),
      gain: (db) => `Gain ${signed(db)} dB`, split: (at) => `✂ Split ${at}`, cutRange: (n) => `✂ Cut range, ${enCount(n, 'clip')}`,
    },
    hud: {
      rendering: 'Rendering to audio…', renderingOne: (name) => `Rendering ${name} to audio…`,
      rendered: (name, beats) => `${name} is now audio (${enSpan(beats)}), you can turn it back`,
      renderedPattern: (name, beats) => `${name} added to the Audio tab (${enSpan(beats)})`,
      renderFailed: (why) => `Could not render: ${why}`,
      noActiveClips: 'No active clips on this track', allMuted: 'All selected clips are muted', pickFirst: 'Select a clip or a track first',
      restored: (n) => `${enCount(n, 'clip')} back to pattern`, nothingToRestore: 'The original pattern was not found',
      locked: (name) => `${name} is locked`, placed: (name, bar) => `${name}, bar ${bar}`, fit: 'Fit to view',
      tool: (name) => `Tool: ${name}`, selectionCleared: 'Selection cleared', hand: 'Pan (hold H)', sweep: 'Drag to delete',
      copied: (n) => `Copied ${enCount(n, 'clip')}`, cut: (n) => `Cut ${enCount(n, 'clip')}`, pasted: (n) => `Pasted ${enCount(n, 'clip')}`,
      duplicated: (n) => `Duplicated ${enCount(n, 'clip')}`, removed: (n) => `Deleted ${enCount(n, 'clip')}`, selectedAll: 'All clips selected',
      undo: 'Undone', redo: 'Redone', browserHidden: 'Clip browser hidden (B)', browserShown: 'Clip browser open (B)',
      snapOn: 'Snap on (G)', snapOff: 'Snap off (G)', grid: (size) => `Grid: ${size}`,
      unique: (name) => `Unique: ${name}`, uniqueDone: 'Clip made unique', marker: (label) => `Marker: ${label}`, markerAdded: 'Marker added',
      height: (percent) => `Track height: ${percent}%`, zoom: (percent) => `Zoom: ${percent}%`, muteToggled: 'Mute toggled (M)',
      loopFromSelection: 'Loop set to the selection (L)', loopAdded: '4 bar loop added (L)', inserted: (name) => `Added ${name}`,
    },
  },
};

const textsFor = (locale) => ARRANGEMENT_TEXTS[locale] || ARRANGEMENT_TEXTS.en;

export const useArrangementTexts = () => textsFor(useLocaleStore((s) => s.locale));
/** For canvas drawing and other code outside components. */
export const arrangementTexts = () => textsFor(useLocaleStore.getState().locale);
