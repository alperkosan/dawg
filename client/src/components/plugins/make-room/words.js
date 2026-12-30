/**
 * From measurements to sentences: [key, values] of the locale store. Each belongs to a moment: `hit`, when the kick sounds;
 * `after`, when the bass has to be heard behind it; `song`, all the way through. A thing that is not heard is always called by
 * its name, with the same words as in the picture.
 */
import { isCovered } from './sound';

export const GOAL = 6.5; // dB the head of a kick stands above the bass
export const UNDER = GOAL - 1.6; // below this it is not heard freely
const half = (v, locale) => (Math.round(Math.abs(v) * 2) / 2).toLocaleString(locale);

/** What a place of the one control does to the ear, so that nobody has to judge it: good or too much. */
export function placeWords({ settings, now, found }) {
  const { depth } = settings, { over } = now;
  if (over < UNDER) return [over < UNDER - 2.5 || !depth ? 'room.at.under' : 'room.at.nearly'];
  if (isCovered(now) && !found.advice.shorten && depth > found.settings.depth) return ['room.at.late'];
  if (depth >= found.settings.depth + 5 && over > GOAL + 1.4) return ['room.at.much'];
  if (depth > found.settings.depth + 2 && over > GOAL + 0.8) return ['room.at.more'];
  return [depth ? 'room.at.good' : 'room.at.none'];
}

/**
 * The rows under the picture: { hit, after, song }, each { mark: done | job | info, text, job: { does, title, by }, back }.
 * found: the solver's answer; now, dry: measured with these settings and without the effect; settings; own: set by hand;
 * steps: what was changed from here and still stands; can: { shorten, fader }; first: the answer before those steps;
 * other: the name of another channel that carries the bass too: then this one is not too weak by itself;
 * old: the song as it was is heard, the rows speak of that; compressor: another one is pushed down by the same kick.
 */
export function rowsFor({ found, now, dry, settings, own, steps = {}, can, first = null, old = false, compressor = false, other = null, locale }) {
  const { advice } = found, { depth } = settings, was = first || { found, dry }, eased = Math.max(0, dry.eaten - now.eaten), rows = {};
  const weak = settings.align && eased ? [['room.hit.weak', { count: eased }]] : [];
  if (old) rows.hit = { mark: 'info', text: [[was.dry.over < UNDER ? 'room.old.under' : was.found.settings.align && was.dry.eaten > 0 ? 'room.old.weak' : 'room.old.clear']] };
  else if (compressor) rows.hit = { mark: 'job', text: [['room.compressor']], job: { does: 'compressor', title: ['room.compressorOff'] } };
  else if (advice.flip) rows.hit = { mark: 'job', text: [['room.flipText']], job: { does: 'flip', title: ['room.flip'] } };
  else if (own) rows.hit = { mark: 'info', text: [placeWords({ settings, now, found })] };
  else if (settings.flip) rows.hit = { mark: 'done', text: [['room.flipped']], back: 'flip' };
  else if (!depth) rows.hit = { mark: 'done', text: weak.length ? weak : [[steps.sound ? 'room.hit.newKick' : steps.first ? 'room.hit.still' : 'room.hit.clear']] };
  else if (steps.kick && !was.found.settings.depth) rows.hit = { mark: 'done', text: [['room.hit.shorter', { by: half(depth, locale) }]] };
  else rows.hit = { mark: 'done', text: [[dry.over < GOAL - 1 ? 'room.hit.under' : 'room.hit.little'], ...weak] };

  const long = old ? was.found.advice.shorten : advice.shorten;
  if (steps.kick) rows.after = { mark: old ? 'info' : 'done', text: [[old ? 'room.after.long' : long ? 'room.after.bit' : 'room.after.cut']], back: 'kick' };
  else if (long) rows.after = { mark: can.shorten && !old ? 'job' : 'info', text: [['room.after.long'], ...(can.shorten ? [] : [['room.after.byHand']])], ...(can.shorten && { job: { does: 'shorten', title: ['room.shorten'] } }) };
  else rows.after = { mark: 'done', text: [['room.after.clear']] };
  // Pulled too far, the bass is late. The way back is beside the control
  if (own && !old && !long && isCovered(now)) rows.after = { ...rows.after, mark: 'info', text: [[steps.kick ? 'room.after.cutOnly' : 'room.after.late']] };

  const by = advice.raise?.by || (advice.lower ? -advice.lower.by : 0), way = (v) => (v > 0 ? 'raise' : 'lower');
  if (steps.fader) { const { after, before } = steps.fader.made.fader, moved = after - before; rows.song = { mark: old ? 'info' : 'done', text: [[old ? `room.song.${way(moved)}` : `room.song.${way(moved)}d`, { by: (Math.round(Math.abs(moved) * 10) / 10).toLocaleString(locale) }]], back: 'fader' }; }
  else if (by > 0 && other) rows.song = { mark: 'info', text: [['room.song.shared', { name: other }]] };
  else if (by) rows.song = { mark: can.fader && !old ? 'job' : 'info', text: [[`room.song.${way(by)}`], ...(can.fader ? [] : [['room.song.moves']])], ...(can.fader && { job: { does: 'fader', by, title: [`room.${way(by)}`, { by: half(by, locale) }] } }) };
  return rows;
}

/** Why there are no rows, and what to do then: { title, text, does, action }. */
const ACTIONS = { together: 'first', mixed: 'choose', only808: 'choose', alone: 'choose', same: 'choose', off: 'on', onkick: 'move', ondrum: 'move' };
export const REASONS = ['listening', 'empty', 'frozen', 'only808', 'together', 'mixed', 'alone', 'master', 'failed', 'silent', 'same', 'apart', 'onkick', 'ondrum', 'off'];
export function reasonFor({ state, take, candidates = [], blocked, basses = [], lost }, bypass) {
  const why = bypass ? 'off' : state !== 'ready' ? state : ['silent', 'same', 'apart', 'alone'].includes(take?.found.state) ? take.found.state : null;
  if (!why) return null;
  const free = basses.filter((b) => !b.taken), known = REASONS.includes(why) ? why : 'failed', does = ACTIONS[known];
  const fits = { first: blocked, choose: candidates.length > 0, on: true, move: free.length > 0 }[does];
  const text = does === 'move' && !fits ? (basses.length ? 'room.noneText.taken' : 'room.noneText.noBass') : known === 'together' && !blocked ? 'room.noneText.below' : does === 'choose' && !fits ? `room.noneText.${known}None` : `room.noneText.${known}`;
  return { why: known, title: [`room.none.${known}`], text: [text], ...(fits && { does }), ...(does === 'move' && { basses: free }), lost };
}
