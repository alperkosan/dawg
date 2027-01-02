import { useLocaleStore } from '@/store/useLocaleStore';

const TEXTS = {
  tr: {
    tab: 'Analiz', tabHint: 'Hangi ses, hangi vuruşta, hangi notada? Gör, dinle, EQ aç',
    mix: 'Bütün şarkı', source: 'Bakılan ses', show: { mine: 'Benim', reference: 'Referans', difference: 'Fark' }, showHint: 'Turuncu: sende fazla. Mavi: sende eksik.',
    needReference: 'Önce bir referans parça seç', addReference: 'Referans seç', bars: 'ölçü', bar: 'Ölçü', back: 'Önceki ölçüler', on: 'Sonraki ölçüler',
    again: 'Yeniden ölç', outdated: 'Miks değişti', measure: 'Bu ölçüleri ölç', rendering: 'Şarkı işleniyor', comparing: 'Referansla karşılaştırılıyor', measuring: 'Ölçülüyor',
    failed: 'Ölçülemedi. Bu ölçülerde ses veren bir klip olduğundan emin ol ve yeniden dene.', silent: 'Bu ölçülerde ses yok.',
    picture: 'Sesin resmi: sağa doğru zaman, yukarı doğru nota. Bir yer seçmek için sürükle.', hint: 'Bir yeri seçmek için üstünde sürükle. Kimin sesi olduğunu görür, yalnız orayı dinlersin.',
    chosen: 'Seçilen yer', hearMine: 'Benimkini dinle', hearReference: 'Referansı dinle', stop: 'Durdur', whoHere: 'Burada çalanlar', nobody: 'Burada duyulan bir kanal yok.', eq: 'EQ bandı aç', eqHint: (name) => `${name} kanalının EQ'suna bu yerde bir bant koyar`, clear: 'Seçimi kaldır',
    differs: 'En çok duyulan farklar', same: 'Bu ölçülerde duyulur bir fark yok.', always: 'her adımda', steps: (list) => `${list.join(', ')}. adımda`, more: 'fazla', less: 'eksik',
    missing: 'Sende olmayan notalar', extra: 'Yalnız sende olan notalar', late: 'Zamanlama', lateBy: (step, ms) => `${step}. adım ${ms} ms ${ms > 0 ? 'geç' : 'erken'}`, onTime: 'Vuruşlar 5 ms içinde tutuyor.',
    where: (bar) => `Referansın ${bar}. ölçüsü`, earlier: 'Referansı bir ölçü geri al', later: 'Referansı bir ölçü ileri al', unsure: 'Referansta benzer bir yer bulunamadı. Ölçüyü oklarla kendin seç.', distance: (v) => `Uzaklık ${v} dB`,
  },
  en: {
    tab: 'Analysis', tabHint: 'Which sound, on which step, at which note? See it, hear it, open an EQ there',
    mix: 'The whole song', source: 'Sound shown', show: { mine: 'Mine', reference: 'Reference', difference: 'Difference' }, showHint: 'Orange: too much in yours. Blue: missing in yours.',
    needReference: 'Choose a reference song first', addReference: 'Choose a reference', bars: 'bars', bar: 'Bar', back: 'Earlier bars', on: 'Later bars',
    again: 'Measure again', outdated: 'The mix has changed', measure: 'Measure these bars', rendering: 'Rendering the song', comparing: 'Comparing with the reference', measuring: 'Measuring',
    failed: 'It could not be measured. Check that a clip is audible in these bars and try again.', silent: 'These bars are silent.',
    picture: 'Picture of the sound: time to the right, notes upwards. Drag to choose a place.', hint: 'Drag over a place to choose it. You see whose sound it is and hear only that.',
    chosen: 'Chosen place', hearMine: 'Hear mine', hearReference: 'Hear the reference', stop: 'Stop', whoHere: 'Playing here', nobody: 'No channel is heard here.', eq: 'Open an EQ band', eqHint: (name) => `Puts a band into the EQ of ${name} at this place`, clear: 'Clear the choice',
    differs: 'What is heard to differ most', same: 'No audible difference in these bars.', always: 'on every step', steps: (list) => `on step ${list.join(', ')}`, more: 'too much', less: 'missing',
    missing: 'Notes you do not have', extra: 'Notes only you have', late: 'Timing', lateBy: (step, ms) => `step ${step} ${Math.abs(ms)} ms ${ms > 0 ? 'late' : 'early'}`, onTime: 'The hits are within 5 ms.',
    where: (bar) => `Bar ${bar} of the reference`, earlier: 'Move the reference back one bar', later: 'Move the reference on one bar', unsure: 'No similar place was found in the reference. Choose the bar with the arrows.', distance: (v) => `Distance ${v} dB`,
  },
};

const hertz = (hz, locale) => (hz >= 1000 ? `${(Math.round(hz / 100) / 10).toLocaleString(locale)} kHz` : `${Math.round(hz)} Hz`);
export function useAnalysisTexts() {
  const locale = useLocaleStore((s) => s.locale), text = TEXTS[locale] || TEXTS.en;
  return {
    ...text,
    hz: (v) => hertz(v, locale),
    range: (low, high) => `${hertz(low, locale)} - ${hertz(high, locale)}`,
    db: (v, digits = 0) => `${Math.abs(v).toLocaleString(locale, { maximumFractionDigits: digits, minimumFractionDigits: digits })} dB`,
    number: (v) => v.toLocaleString(locale, { maximumFractionDigits: 1, minimumFractionDigits: 1 }),
  };
}
