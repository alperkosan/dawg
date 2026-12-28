import { countOf, mixOf, seconds } from '@/lib/audio/effects/delay/rules';

export const nameOf = (i, t) => ['1/32', '1/16', '1/8', '1/4', '1/2'][i] || t('d' + i);
export const time = (v) => Number((v * 1000).toFixed(1)) + ' ms';
export const interval = (a, t) => a.tempoSync ? nameOf(a.noteDivision, t) : time(seconds(a));
export const percent = (v, locale) => locale === 'tr' ? '%' + Math.round(v * 100) : Math.round(v * 100) + '%';
export const model = (a) => ['Digital', 'Tape', 'Analog', 'BBD'][a.delayModel];
export function legacy(a, t, locale) {
  const side = (name, duration, fb) => [t(name), time(a.tempoSync ? seconds(a) : duration), 'Feedback ' + percent(fb, locale)].join(' ');
  return [model(a), side('left', a.timeLeft, a.feedbackLeft), side('right', a.timeRight, a.feedbackRight),
    ...['saturation', 'wobble', 'flutter', 'diffusion', 'width', 'pingPong'].filter((k) => a[k] || k === 'width').map((k) =>
      (k === 'pingPong' ? 'Ping-pong' : k[0].toUpperCase() + k.slice(1)) + ' ' + percent(a[k], locale))].join(' · ');
}

export function words({ a, q, source, picked, off, bypass, ringing, t, locale }) {
  const { notes, record, recording, empty } = q, n = countOf(a);
  const chosen = notes.filter((v) => picked.has(v.key)), size = new Set(chosen.map((v) => v.key)).size;
  const hits = new Map(chosen.map((v) => [v.onset, v]));
  const extra = [];
  if (!off && n) notes.forEach((v, i) => { if (!picked.has(v.key) && hits.has(v.onset)) extra.push(i); });
  const same = size && chosen[0].pad && chosen.every((v) => v.sound === chosen[0].sound);
  const subject = record ? t('record') : same ? size + ' ' + chosen[0].name : size ? t(size === 1 ? 'one' : 'some', { n: size }) : t('every');
  let text = t('result', { subject, interval: interval(a, t), n, ping: a.pingPong >= 0.5 ? t('ping') : '' });
  const repeats = chosen.some((v) => source.counts.get(v.key) > 1);
  let clue = picked.size ? t(repeats ? 'repeat' : 'edit') : t('choose');
  if (extra.length) {
    const to = notes[extra[0]], from = hits.get(to.onset);
    clue = to.sound === from.sound ? t('shared') : t('together', { from: from.name, to: to.name });
  } else if (recording) clue = t(record ? 'recordInfo' : 'mixed');
  else if (!off && n && size && ringing) clue = t('tails');
  else if (notes.some((v) => !v.selectable)) clue = t('noId');
  if (n > 12) text = t('long');
  if (picked.size && !size && !record) text = t('other');
  if (!a.engine) {
    text = [t('legacy'), model(a), interval(a, t), 'Mix ' + percent(a.wet, locale)].join(' · ');
    clue = t(a.tempoSync ? 'legacySync' : 'legacyInfo');
  }
  if (!n) text = t(a.wet ? 'silent' : 'zero');
  if (!mixOf(a).dry) text = !a.wet ? t('muted') : t('full') + (n ? '' : ' ' + t('silent'));
  if (off) text = t(bypass ? 'bypassed' : 'bare');
  if (empty) {
    const blank = !source.score.length && !source.audio.length;
    text = t(blank ? 'noSound' : 'emptyPage');
    clue = blank ? t('try') : '';
  }
  return { text, clue, extra };
}
