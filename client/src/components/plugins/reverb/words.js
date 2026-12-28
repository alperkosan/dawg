const places = [
  [0, 'Oda', 'Duvarlar yakında, ses çabuk söner.', 'odada', 'Room', 'Close walls, a short tail.', 'in the room'],
  [4, 'Taş oda', 'Sert duvarlardan parlak bir yankı döner.', 'taş odada', 'Stone room', 'Bright reflections off hard walls.', 'in the stone room'],
  [1, 'Salon', 'Ses genişler, yumuşakça söner.', 'salonda', 'Hall', 'Sound spreads out and fades gently.', 'in the hall'],
  [5, 'Büyük yer', 'Uzakta uzun, koyu bir uğultu kalır.', 'büyük bir yerde', 'Grand', 'A long, dark rumble in the distance.', 'in a vast space'],
  [2, 'Plaka', 'Asılı metal levha, hemen dolar ve parlak çınlar.', 'plakada', 'Plate', 'Suspended metal, bright and fast to bloom.', 'on the plate'],
  [3, 'Yay', 'Gergin yaylar seker ve titrer.', 'yayda', 'Spring', 'Taut springs bounce and vibrate.', 'on the spring'],
];

export function words(locale, tr) {
  const choose = (a, b) => locale === 'tr' ? a : b;
  const number = (v, n = 1) => choose(v.toFixed(n).replace('.', ','), v.toFixed(n));
  const percent = (v) => choose('%' + Math.round(v * 100), Math.round(v * 100) + '%');
  const time = (v, n = 1) => number(v, n) + choose(' sn', ' s');
  const beats = (v) => {
    if (v < 0.25) return choose('yarım vuruştan az', 'under half a beat');
    const full = Math.round(v), b = full && Math.abs(v - full) <= 0.27 ? full : Math.round(v * 2) / 2;
    if (b === 0.5) return choose('yarım vuruş', 'half a beat');
    return (Math.abs(v - b) > 0.2 ? choose('yaklaşık ', 'about ') : '') +
      number(b, Number.isInteger(b) ? 0 : 1) + choose(' vuruş', b === 1 ? ' beat' : ' beats');
  };
  const distance = (d) => d <= 0.2 ? choose('çok yakın', 'very close') : d <= 0.45 ? choose('yakın', 'close') :
    d <= 0.75 ? choose('orta', 'midway') : choose('uzak', 'far');
  return { choose, number, percent, time, beats, distance, tr, t: (key) => tr('delay.' + key),
    places: places.map(([id, name, tip, where, en, help, loc]) =>
      ({ id, name: choose(name, en), tip: choose(tip, help), where: choose(where, loc) })) };
}
