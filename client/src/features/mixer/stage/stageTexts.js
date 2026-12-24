import { useLocaleStore } from '@/store/useLocaleStore';

const TEXTS = {
  tr: {
    views: { perspective: 'Sahne', front: 'Frekans', top: 'Kuşbakışı' }, viewLabel: 'Kamera açısı',
    zones: { 60: 'Dip', 250: 'Sıcaklık', 1000: 'Gövde', 4000: 'Netlik', 12000: 'Hava' },
    undo: 'Geri al', compare: 'İlk hali', compareHint: 'Basılı tut: sahneyi açtığındaki miksi duy',
    space: 'Mekân', mute: 'Sustur', solo: 'Solo', reset: 'Pan ve sesi sıfırla',
    clashes: 'Çakışan sesler', clean: 'Çakışma yok', makeRoom: 'Yer aç',
    gaveRoom: (name, hz, db) => `${name}: ${hz} civarı ${db} dB`,
    play: 'Çalmaya başla: her kanal kendi frekans yüksekliğine yerleşsin',
    hint: 'Sürükle: pan ve ses · Noktalar: EQ · Zemin halkası: mekân · Tekerlek: ses',
    hintFront: 'Yatay sürükle: pan · Tekerlek: ses · Noktalar: EQ',
    band: (hz) => `EQ noktası ${hz}`, failed: '3D sahne başlatılamadı',
  },
  en: {
    views: { perspective: 'Stage', front: 'Frequency', top: 'Top' }, viewLabel: 'Camera angle',
    zones: { 60: 'Sub', 250: 'Warmth', 1000: 'Body', 4000: 'Clarity', 12000: 'Air' },
    undo: 'Undo', compare: 'Before', compareHint: 'Hold to hear the mix as it was when you opened the stage',
    space: 'Space', mute: 'Mute', solo: 'Solo', reset: 'Reset pan and volume',
    clashes: 'Clashing sounds', clean: 'No clashes', makeRoom: 'Make room',
    gaveRoom: (name, hz, db) => `${name}: ${db} dB around ${hz}`,
    play: 'Press play and every channel rises to the height of its frequencies',
    hint: 'Drag: pan and volume · Dots: EQ · Floor ring: space · Wheel: volume',
    hintFront: 'Drag sideways: pan · Wheel: volume · Dots: EQ',
    band: (hz) => `EQ point ${hz}`, failed: 'The 3D stage could not start',
  },
};

export const useStageTexts = () => TEXTS[useLocaleStore((s) => s.locale)] || TEXTS.en;
