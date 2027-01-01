import { useLocaleStore } from '@/store/useLocaleStore';

/** Missing this much, the sound itself may not have it to turn up. */
const LARGE = 8;
const num = (amount, locale) => Math.abs(amount).toLocaleString(locale, { maximumFractionDigits: Math.abs(amount) < 10 ? 1 : 0 });

const TEXTS = {
  tr: {
    tab: 'Referans', tabHint: 'Miksini beğendiğin bir parçayla karşılaştır',
    title: 'Miksin beğendiğin bir parçaya ne kadar yakın?',
    drop: 'Beğendiğin parçayı buraya bırak', choose: 'Dosya seç', stays: 'Parça bilgisayarından çıkmaz, bir yere yüklenmez.',
    mine: 'Senin miksin', other: 'Başka parça', part: 'Karşılaştırılan yer', partHint: 'Sürükle: başka bir yeri karşılaştır',
    listen: 'Dinle', stop: 'Durdur', hearMine: 'Benim', hearReference: 'Referans',
    hearBand: (from, to) => `Yalnız ${from}-${to} arasını dinle`, hearAll: 'Aynı yükseklikte dinle', hearReal: 'Gerçek yüksekliğiyle dinle',
    whole: (lufs) => `tamamı ${lufs} LUFS`, measuring: 'Şarkın ölçülüyor', reading: 'Referans ölçülüyor',
    outdated: 'Miks değişti', again: 'Yeniden ölç', before: (amount) => `önce ${amount}`,
    openMaster: 'Master efektleri', matches: 'Tutuyor', allMatch: 'Bu bölümde duyulur bir fark yok. Kulağınla da dene.',
    fix: 'Düzelt', fixHint: 'Master\'da EQ, genişlik ve ses yüksekliğini referansa yaklaştırır. Kendi efektlerine dokunmaz.', fixing: 'Düzeltme deneniyor',
    fixed: 'Master referansa yaklaştırıldı', rest: 'Kalan farkı master çözmez, aşağıdaki kanallardan düzelt.', takeBack: 'Geri al', hearBefore: 'Önce', hearAfter: 'Sonra',
    measuringPart: 'Seçtiğin yer ölçülüyor', onlyPart: 'yalnız seçtiğin yer güncel',
    moves: ['Fazlaydı, azaltıldı', 'Eksikti, artırıldı'], lowMiddle: 'Orta-alt',
    notes: {
      near: 'Master\'da düzeltecek duyulur bir fark yok.', done: 'Düzeltme zaten uygulanmış, üstüne eklenmedi.', noNearer: 'Denendi, referansa yaklaşmadı. Hiçbir şey değiştirilmedi.',
      changed: 'Deneme sürerken miks değişti, düzeltme uygulanmadı. Yeniden dene.', cannotTry: 'Master\'da notalara ya da başka kanala göre çalışan bir efekt var. Onu kapatıp yeniden dene.',
    },
    noSound: 'Seçtiğin yerde ses yok. Şeridi sürükleyip dolu bir yer seç.',
    errors: {
      unreadable: 'Bu dosya açılamadı. MP3, WAV, FLAC, M4A veya OGG dene.', tooLong: 'Parça 12 dakikadan uzun. Daha kısa bir dosya seç.',
      failed: 'Referans ölçülemedi. Yeniden dene.', renderFailed: 'Şarkın ölçülemedi. Ses veren bir klip olduğundan emin ol ve tekrar dene.',
      fixFailed: 'Düzeltme denenemedi, hiçbir şey değiştirilmedi. Yeniden dene.',
    },
    names: { loud: 'Ses yüksekliği', width: 'Genişlik', punch: 'Vuruş canlılığı', sub: 'Dip', bass: 'Bas', warmth: 'Sıcaklık', mud: 'Boğukluk', body: 'Gövde', clarity: 'Netlik', bright: 'Parlaklık', air: 'Hava' },
    says: {
      loud: ['Miksin referanstan kısık', 'Miksin referanstan yüksek'],
      width: ['Miksin referanstan dar', 'Miksin referanstan geniş'],
      punch: ['Vuruşlar referanstan ezik', 'Vuruşlar referanstan sivri'],
      sub: ['En derin bas zayıf', 'En derin bas fazla'], bass: ['Bas zayıf', 'Bas fazla'],
      warmth: ['Sıcaklık eksik', 'Alt taraf kalabalık'], mud: ['Orta-alt boş', 'Boğukluk var'],
      body: ['Gövde zayıf', 'Gövde fazla öne çıkıyor'], clarity: ['Netlik eksik', 'Kulak yoran bölge fazla'],
      bright: ['Parlaklık eksik', 'Fazla parlak'], air: ['Tepedeki hava eksik', 'Tepede fazla tıslama var'],
    },
    advice: {
      loud: ["Master'daki limiter'ın girişini yavaşça aç.", "Limiter'ı gevşet ya da master'ı kıs."],
      width: ['Melodi kanallarını sağa sola dağıt, basla kick ortada kalsın.', "Master'a Imager ekle ve genişliği azalt."],
      punch: ["Limiter ve compressor'ı gevşet, vuruşlar nefes alsın.", "Master'a hafif compressor ekle ya da davulları kıs."],
      sub: ["Kick ya da bas kanalını aç, sonra master EQ'da 40 Hz civarını dene.", "Kick ya da bas kanalını kıs, 40 Hz civarını azalt."],
      bass: ['Kick ya da bas kanalını aç.', 'Kick ya da bas kanalını kıs.'],
      warmth: ['Bas ve akor seslerinde 180 Hz civarını aç.', 'Bas dışındaki kanallarda 180 Hz altını kes.'],
      mud: ['Akor ve melodi seslerinde 350 Hz civarını biraz aç.', 'Akor ve melodi seslerinde 350 Hz civarını kıs.'],
      body: ['Melodi kanallarını biraz aç.', 'Melodi kanallarını biraz kıs.'],
      clarity: ['Melodi ve trampette 3 kHz civarını aç.', 'En sert sesi bul, 3 kHz civarını kıs.'],
      bright: ["Hi-hat'i aç ya da melodiye 7 kHz ekle.", "Hi-hat'i kıs ya da 7 kHz civarını azalt."],
      air: ["Master EQ'da 12 kHz üstünü hafifçe aç.", "Hi-hat'te ya da master EQ'da 12 kHz üstünü azalt."],
    },
    large: 'Yetmezse bu bölgede daha dolu bir ses seç.',
  },
  en: {
    tab: 'Reference', tabHint: 'Compare your mix with a song you like',
    title: 'How close is your mix to a song you like?',
    drop: 'Drop a song you like here', choose: 'Choose a file', stays: 'The song stays on your computer and is not uploaded.',
    mine: 'Your mix', other: 'Another song', part: 'Compared part', partHint: 'Drag to compare another part',
    listen: 'Listen', stop: 'Stop', hearMine: 'Mine', hearReference: 'Reference',
    hearBand: (from, to) => `Hear only ${from}-${to}`, hearAll: 'Hear at the same loudness', hearReal: 'Hear at its real loudness',
    whole: (lufs) => `${lufs} LUFS overall`, measuring: 'Measuring your song', reading: 'Measuring the reference',
    outdated: 'The mix has changed', again: 'Measure again', before: (amount) => `was ${amount}`,
    openMaster: 'Master effects', matches: 'Matches', allMatch: 'No audible difference in this part. Check it by ear too.',
    fix: 'Correct', fixHint: 'Brings EQ, width and loudness of the master nearer to the reference. Your own effects stay as they are.', fixing: 'Trying a correction',
    fixed: 'The master is nearer to the reference', rest: 'The master cannot solve what is left. Use the channels below.', takeBack: 'Undo', hearBefore: 'Before', hearAfter: 'After',
    measuringPart: 'Measuring the chosen part', onlyPart: 'only the chosen part is up to date',
    moves: ['Too much, reduced', 'Too little, raised'], lowMiddle: 'Low middle',
    notes: {
      near: 'There is no audible difference the master could correct.', done: 'The correction is already there. Nothing was added to it.', noNearer: 'It was tried and came no nearer. Nothing was changed.',
      changed: 'The mix changed meanwhile, so nothing was corrected. Try again.', cannotTry: 'An effect on the master follows notes or another channel. Switch it off and try again.',
    },
    noSound: 'The chosen part is silent. Drag the strip to a fuller one.',
    errors: {
      unreadable: 'This file could not be opened. Try MP3, WAV, FLAC, M4A or OGG.', tooLong: 'The song is longer than 12 minutes. Choose a shorter file.',
      failed: 'The reference could not be measured. Try again.', renderFailed: 'Your song could not be measured. Check that a clip is audible and try again.',
      fixFailed: 'The correction could not be tried and nothing was changed. Try again.',
    },
    names: { loud: 'Loudness', width: 'Width', punch: 'Punch', sub: 'Sub', bass: 'Bass', warmth: 'Warmth', mud: 'Mud', body: 'Body', clarity: 'Clarity', bright: 'Brightness', air: 'Air' },
    says: {
      loud: ['Quieter than the reference', 'Louder than the reference'],
      width: ['Narrower than the reference', 'Wider than the reference'],
      punch: ['Hits are flatter than the reference', 'Hits stick out more than the reference'],
      sub: ['The deepest bass is weak', 'Too much of the deepest bass'], bass: ['The bass is weak', 'Too much bass'],
      warmth: ['It lacks warmth', 'The low end is crowded'], mud: ['The low middle is empty', 'It sounds muddy'],
      body: ['It lacks body', 'The middle sticks out'], clarity: ['It lacks clarity', 'Too much where the ear tires'],
      bright: ['It lacks brightness', 'It is too bright'], air: ['It lacks air on top', 'Too much hiss on top'],
    },
    advice: {
      loud: ['Slowly turn up the input of the limiter on the master.', 'Ease the limiter or turn the master down.'],
      width: ['Spread the melody channels left and right; keep kick and bass in the middle.', 'Add an Imager to the master and reduce its width.'],
      punch: ['Ease the limiter and compressor so the hits can breathe.', 'Add a gentle compressor to the master or turn the drums down.'],
      sub: ['Turn up the kick or bass, then try the master EQ around 40 Hz.', 'Turn the kick or bass down, or cut around 40 Hz.'],
      bass: ['Turn up the kick or the bass.', 'Turn down the kick or the bass.'],
      warmth: ['Raise bass and chords around 180 Hz.', 'Cut below 180 Hz on everything but the bass.'],
      mud: ['Raise chords and melody a little around 350 Hz.', 'Cut chords and melody around 350 Hz.'],
      body: ['Turn the melody channels up a little.', 'Turn the melody channels down a little.'],
      clarity: ['Raise melody and snare around 3 kHz.', 'Find the harshest sound and cut it around 3 kHz.'],
      bright: ['Turn the hi-hat up or add 7 kHz to the melody.', 'Turn the hi-hat down or cut around 7 kHz.'],
      air: ['Gently raise the master EQ above 12 kHz.', 'Cut above 12 kHz on the hi-hat or the master EQ.'],
    },
    large: 'If that is not enough, choose a sound that is fuller here.',
  },
};

export function useReferenceTexts() {
  const locale = useLocaleStore((s) => s.locale);
  const text = TEXTS[locale] || TEXTS.en;
  return {
    ...text,
    db: (amount) => `${num(amount, locale)} dB`,
    lufs: (value) => value.toLocaleString(locale, { maximumFractionDigits: 1, minimumFractionDigits: 1 }),
    hz: (value) => (value >= 1000 ? `${value / 1000} kHz` : `${value} Hz`),
    moved: (moves) => text.moves.flatMap((why, up) => {
      const list = moves.filter(({ amount }) => amount > 0 === Boolean(up));
      return list.length ? [`${why}: ${list.map(({ id, amount }) => `${id === 'mud' ? text.lowMiddle : text.names[id]} ${num(amount, locale)} dB`).join(', ')}`] : [];
    }),
    say: ({ id, amount }) => text.says[id][amount > 0 ? 1 : 0],
    advise: ({ id, amount, band }) => `${text.advice[id][amount > 0 ? 1 : 0]}${band && amount < -LARGE ? ` ${text.large}` : ''}`,
  };
}
