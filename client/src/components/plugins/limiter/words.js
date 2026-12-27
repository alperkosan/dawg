/** What the window of a Limiter says. Which of it is true is decided in lib/audio/effects/limiter/rules.js. */
export const inWords = (locale) => (value, digits = 1) => {
  const text = Math.abs(value).toLocaleString(locale === 'en' ? 'en' : 'tr', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return value < 0 && /[1-9]/.test(text) ? `−${text}` : text;
};

const LABEL = { ready: 'ready', crushed: 'crushed', quiet: 'quiet', watch: 'watch', plain: 'plain', moved: 'moved', little: 'little', needless: 'needless' };
/** An apostrophe and a case ending do not come out of a rule: every kind of hit brings its own words */
const listOf = (kinds, t) => kinds.map(([kind, count]) => t(`limiter.kind.${kind}${count === 1 ? '.one' : ''}`, { count })).join(` ${t('limiter.and')} `);

/** @returns {{ mark, label, main, short, more, go, goes }} `go`: what the button does, `goes`: what it says */
export function tell(said, { t, num, name = (type) => type }) {
  const { mark, say, more, go, kinds = [], on = 'hit', count, gained = 0, over = 0, enough, missing = 0, apart = 0, room = 0, channel, next, volume = 0, after } = said;
  const list = listOf(kinds, t), values = {
    list, count, on: t(`limiter.on.${on}`), gained: num(Math.abs(gained)), over: num(over), missing: num(missing), apart: num(apart), room: num(room),
    freed: num(channel?.freed || 0), channel: channel?.name, next: next && name(next.type), louder: num(next?.louder || 0), volume: num(volume), after: after && name(after),
  };
  const w = (key) => t(`limiter.${key}`, values);
  const label = say === 'fader' ? w('mark.fader') : w(`mark.${LABEL[mark]}`);
  let main, short;
  if (['hot', 'raised', 'lowered', 'same'].includes(say)) {
    const first = w(say === 'hot' && go ? 'say.hotShort' : `say.${say}`); // beside a button there is less room
    main = enough ? `${first} ${w('say.enough')}` : `${say === 'hot' ? '' : `${first} `}${w('say.notEnough')}`;
    short = enough ? w(`short.${say}`) : w('short.notEnough');
  } else if (say === 'pumping') {
    main = `${w('say.pumping')}${kinds.length ? `, ${w(said.here ? 'say.andCrushedHere' : 'say.andCrushed')}` : ''}.`;
    short = kinds.length ? w('short.crushed') : w('short.pumping');
  } else {
    main = w(`say.${say}`);
    short = t(`limiter.short.${say}`, values);
    if (short === `limiter.short.${say}`) short = main;
  }
  return { mark, label, main, short, more: more ? w(`more.${more}`) : '', go, goes: go ? w(`go.${go}`) : '' };
}
