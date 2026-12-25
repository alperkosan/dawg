import { useLocaleStore } from '@/store/useLocaleStore';

const TEXTS = {
  tr: {
    label: 'Başka hoparlörden dinle',
    names: { mono: 'Mono', phone: 'Telefon' },
    hints: { mono: 'Sağı ve solu birleştirip dinle: kulüp, kafe, tek hoparlör', phone: 'Küçük bir telefon hoparlöründen duyulur gibi dinle' },
    now: { mono: 'Mono dinliyorsun', phone: 'Telefon gibi dinliyorsun' },
    waiting: 'Şarkıyı çal, kaybolan sesleri burada söyleyeyim', listening: 'Dinliyorum…',
    fine: { mono: 'Her kanal mono olunca da duyuluyor', phone: 'Her kanal telefonda da duyuluyor' },
    lost: 'Kaybolan', open: (name) => `${name} kanalını ve efektlerini aç`,
    advice: {
      mono: 'Sağı ile solu birbirini götürüyor. Kanalda chorus veya genişletme varsa azalt.',
      phone: "Telefon derin sesi çalamaz. Kanalda Saturator'ı aç ya da dozunu artır: üst tonları duyulur, bas kulakta tamamlanır.",
    },
    off: 'Normale dön', onlyYou: 'Yalnız kulağına gider, şarkı değişmez',
  },
  en: {
    label: 'Listen on other speakers',
    names: { mono: 'Mono', phone: 'Phone' },
    hints: { mono: 'Hear left and right as one: clubs, cafes, a single speaker', phone: 'Hear it roughly as a small phone speaker plays it' },
    now: { mono: 'You are listening in mono', phone: 'You are listening as on a phone' },
    waiting: 'Play the song and the sounds that go missing are named here', listening: 'Listening…',
    fine: { mono: 'Every channel is still heard in mono', phone: 'Every channel is still heard on a phone' },
    lost: 'Going missing', open: (name) => `Open ${name} and its effects`,
    advice: {
      mono: 'Its left and right cancel each other. Reduce chorus or widening on the channel.',
      phone: 'A phone cannot play deep sound. Use a Saturator on the channel or drive it harder: its overtones are heard and the ear fills in the bass.',
    },
    off: 'Back to normal', onlyYou: 'Only you hear it, the song does not change',
  },
};

export const useListenTexts = () => TEXTS[useLocaleStore((s) => s.locale)] || TEXTS.en;
