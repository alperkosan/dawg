/**
 * Listens to a stretch of the song for the window of a Transient, in the background. It starts with the window and ends with it.
 * It never changes a setting: it says what is there, and what the engine makes of it.
 *
 * The window has something to show as soon as one sound has been heard; the others follow, and last of all the whole song, to
 * see whether it goes over. While something new is listened to, what was heard before stays usable and is called old.
 *
 * status: { state, … }
 *   'listening' { share, old? }   old: the status that was ready before
 *   'ready'     { mode, who, names, facts, waiting, before, over, held, outline, song, place, stretch, moves }
 *               mode 'sounds': each has its own settings; 'one': the only sound of the channel; 'hits': nobody knows what is hit
 *               short: the sounds that are short hits, by name: only their tails can be too long
 *               waiting: sounds that have not been heard yet; over: dBFS the song reaches without this effect, null: not known yet
 *   'empty' nothing plays here | 'still' { outline } no hits in it | 'failed'
 */
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { isLoading, isSilent } from '../limiter/listen.js';
import { openWorkshop } from '../workshop.js';
import { levelsFor } from './levels.js';
import { around, hear, hearSound, marksOf, movedBy, placeOf, RATE, songNow, stretches } from './listen.js';
import { TRIED, answerOf, clean, isHit, isOlder, lengthOf } from './rules.js';
import { isPitched } from './sounds.js';

const NOTICE = 200; // ms until a change is looked at: a drag is many changes
const PATIENCE = 900; // ms without another change until it is rendered again
const RETRY = 1200, RETRIES = 25; // sounds that are still loading
const TRIES = 3; // stretches of a recording that are listened to until one has hits
const KEEP = 2;

const known = new Map(); // what was rendered: name -> { stretch, whole, levels, stems }
const answers = new Map(); // name, sound and top -> how it answers to its settings
const remember = (map, key, value, keep) => { map.delete(key); map.set(key, value); while (map.size > keep) map.delete(map.keys().next().value); return value; };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const effectAt = ([trackId, effectId]) => useMixerStore.getState().mixerTracks.find((t) => t.id === trackId)?.insertEffects?.find((fx) => fx.id === effectId);

/** Several workers that all know the same channel */
class Hands {
  constructor() {
    this.shared = typeof SharedArrayBuffer !== 'undefined' && globalThis.crossOriginIsolated;
    this.list = Array.from({ length: Math.max(1, Math.min(this.shared ? 3 : 2, (globalThis.navigator?.hardwareConcurrency || 4) >> 1)) }, () => openWorkshop('/worklets/transient/transient.worker.js'));
    this.id = 0;
    this.next = 0;
  }
  give(x) { return this.shared ? x.map((side) => { const y = new Float32Array(new SharedArrayBuffer(side.length * 4)); y.set(side); return y; }) : x; }
  async all(task, data) { const own = data.x ? { ...data, x: this.give(data.x) } : data; return (await Promise.all(this.list.map((hand) => hand.run(task, own))))[0]; }
  any(task, data) { return this.list[this.next++ % this.list.length].run(task, data); }
  stop() { this.list.forEach((hand) => hand.stop()); }
}

export class Study {
  constructor(at) { this.at = at; this.count = 0; this.status = { state: 'listening', share: 0 }; this.views = new Set(); }

  watch(view) {
    this.views.add(view);
    if (this.views.size === 1) this._begin();
    return () => { this.views.delete(view); if (!this.views.size) this._end(); };
  }
  say(status) { this.status = status; this.views.forEach((view) => view()); }

  _begin() {
    this.gone = false;
    this.visit = {}; // opened again while the last visit was still at work
    this.busy = null;
    const later = () => { clearTimeout(this.timer); this.timer = setTimeout(() => this._look(), NOTICE); }, when = (store, pick) => store.subscribe((state, old) => { if (pick(state).some((v, i) => v !== pick(old)[i])) later(); });
    this.stops = [
      when(useArrangementStore, (s) => [s.patterns, s.activePatternId, s.arrangementClips, s.arrangementTracks]),
      when(usePlaybackStore, (s) => [s.bpm]),
      when(useInstrumentsStore, (s) => [s.instruments]),
      when(useMixerStore, (s) => [s.mixerTracks, s.mutedChannels, s.monoChannels]),
    ];
    this.tries = 0;
    this.say({ state: 'listening', share: 0 });
    this._look(true);
  }
  _end() {
    this.gone = true;
    clearTimeout(this.timer);
    clearTimeout(this.pause);
    this.stops.forEach((stop) => stop());
    this.hands?.stop();
    this.hands = this.wanted = this.done = this.shown = null;
  }

  /** What the project says now. A change is told at once, and heard a moment later. */
  _look(first = false) {
    const fx = effectAt(this.at);
    if (this.gone || !fx) return;
    let song, place;
    try { song = songNow(); place = placeOf(song, this.at, isOlder(fx.settings)); } catch (error) { console.warn('Transient could not read the song:', error); this.wanted = null; this.say({ state: 'failed' }); return; }
    if (isSilent(place.part)) { this.wanted = null; this.say({ state: 'empty' }); return; }
    const { state } = this.status;
    if (this.wanted === place.name) { this.now = { song, place }; if (state === 'ready') { this._moves(song); this._others(song); } return; }
    this.wanted = place.name;
    this.now = { song, place };
    this.say({ state: 'listening', share: 0, old: state === 'ready' ? this.status : this.status.old });
    this._listen(first || known.has(place.name) ? 0 : PATIENCE);
  }

  /** The song moves a setting of this effect: known without listening again */
  _moves(song) { const moves = movedBy(song, this.at), curves = (list) => JSON.stringify([...list].map(([key, { clips }]) => [key, clips.map(({ startTime, duration, offset, points }) => [startTime, duration, offset, points])])); if (curves(moves) !== curves(this.status.moves)) this.say({ ...this.status, moves }); }

  /** Something behind this effect or on another channel has changed: only whether the song goes over has to be asked again */
  _others(song) {
    const { shown, visit } = this;
    if (this.busy || !shown || this.status.mix === undefined || around(song, this.at).name === this.status.mix) return;
    this.say({ ...this.status, mix: null, over: null, held: false });
    clearTimeout(this.pause);
    this.pause = setTimeout(() => {
      if (this.gone || this.visit !== visit || this.shown !== shown || this.busy) return;
      this._song(this.now.song, shown.stretch, shown.id, () => this.gone || this.visit !== visit).catch((error) => { if (!this.gone) console.warn('Transient could not listen to the song:', error); });
    }, PATIENCE);
  }

  /** Only the latest song counts; a render that has begun is let finish, two at once would slow down the studio. */
  _listen(patience) {
    this.asked = Date.now() + patience;
    if (this.busy) return;
    const { visit } = this, left = () => this.gone || this.visit !== visit;
    this.busy = (async () => {
      while (!left() && this.wanted && this.done !== this.wanted) {
        const rest = this.asked - Date.now();
        if (rest > 0) { await wait(rest); continue; }
        const { wanted } = this;
        try { await this._study(wanted, left); } catch (error) {
          if (left()) break;
          if (wanted === this.wanted) { console.warn('Transient could not listen to the song:', error); this.done = wanted; this.say({ state: 'failed' }); }
        }
      }
      if (left()) return;
      this.busy = null;
      if (this.status.state === 'ready') this._others(this.now.song);
    })();
  }
  retry() { this.wanted = this.done = null; this.tries = 0; this._look(true); }

  async _study(name, left) {
    const { song, place } = this.now, { sounds, score, apart } = place, over = () => left() || this.wanted !== name, share = (part) => { if (!over() && this.status.state === 'listening') this.say({ ...this.status, share: part }); };
    if (isLoading(place.part) && this.tries++ < RETRIES) { await wait(RETRY); if (!over()) this.wanted = null; this._look(); return; }
    const kept = known.get(name) || { stretch: null, whole: null, levels: null, stems: new Map() }, list = kept.stretch ? [kept.stretch] : stretches(song, place).slice(0, sounds.length ? 1 : TRIES);
    if (!list.length) { this.done = name; this.say({ state: 'empty' }); return; }
    const pitched = sounds.map((sound) => isPitched(song, sound));
    kept.levels ||= apart || (sounds.length && !pitched[0]) ? await levelsFor(song, this.at, sounds).catch((error) => { console.warn('Transient could not listen to the sounds of this channel:', error); return sounds.map(() => null); }) : sounds.map(() => null);
    if (over()) return;
    share(0.2);
    const id = `${name}#${++this.count}`;
    let opened = null, stretch = null;
    for (const next of list) {
      const whole = kept.whole && next === kept.stretch ? kept.whole : await hear(song, place, next);
      if (over()) return;
      this.hands ||= new Hands();
      const at = (beat) => Math.round(song.map.secondsBetween(whole.start, beat) * RATE), notes = score.map(({ beat, sound, louder }) => ({ t: at(beat), sound, louder })).filter(({ t }) => t >= 0 && t < whole.x[0].length);
      opened = await this.hands.all('open', { id, x: whole.x, rate: RATE, from: whole.from, to: whole.to, apart, strangers: place.recording, notes, sounds: sounds.map(({ id: sound, name: label, ends }, i) => ({ id: sound, name: label, ends, levels: kept.levels[i] })), marks: marksOf(song, this.at, place).map(({ beat, name: label }) => ({ t: at(beat), name: label })) });
      if (over()) { this.hands?.all('close', { id }).catch(() => {}); return; }
      Object.assign(kept, { stretch: next, whole });
      stretch = next;
      if (apart || opened.who.length) break;
    }
    remember(known, name, kept, KEEP);
    share(0.5);
    const status = { state: 'ready', mode: apart ? 'sounds' : opened.who[0] === 'one' ? 'one' : 'hits', who: opened.who, names: Object.fromEntries(sounds.map((s) => [s.id, s.name])), facts: opened.facts, short: sounds.filter((s, i) => isHit({ pitched: pitched[i], seconds: lengthOf(kept.levels[i]), name: s.name })).map((s) => s.id), waiting: [], before: { loudness: opened.loudness, peak: opened.peak }, over: null, held: false, outline: opened.outline, song, place, stretch, start: kept.whole.start, moves: movedBy(song, this.at), id, name };
    if (!apart) {
      if (!opened.who.length) { this._close(id); this.done = name; this.say({ state: opened.peak > 1e-3 ? 'still' : 'empty', outline: opened.outline }); return; }
      if (status.mode === 'one') { status.names = { one: sounds[0]?.name || '' }; status.short = status.short.length ? ['one'] : []; }
      this._show(status);
    } else {
      // The sounds one after the other, those that are likely to be looked at first
      const first = this.prefer, order = sounds.map((_, i) => i).sort((a, b) => Number(sounds[b].id === first) - Number(sounds[a].id === first) || Number(/snare/i.test(sounds[b].name)) - Number(/snare/i.test(sounds[a].name)) || a - b);
      status.who = [];
      status.waiting = order.map((i) => sounds[i].id);
      for (const [done, i] of order.entries()) {
        const { id: sound } = sounds[i];
        if (!kept.stems.has(sound)) kept.stems.set(sound, (await hearSound(song, place, sounds[i], stretch)).x);
        if (over()) { this._close(id); return; }
        const facts = await this.hands.all('stem', { id, index: i, x: kept.stems.get(sound) });
        if (over()) { this._close(id); return; }
        const last = this.shown?.id === id ? this.status : status, waiting = last.waiting.filter((other) => other !== sound);
        const next = { ...last, waiting, facts: facts ? { ...last.facts, [sound]: facts } : last.facts, who: facts ? sounds.map((s) => s.id).filter((other) => other === sound || last.who.includes(other)) : last.who };
        if (this.shown?.id === id) this.say(next); else if (next.who.length) this._show(next); else { Object.assign(status, next); share(0.5 + (0.5 * (done + 1)) / order.length); }
      }
      if (this.shown?.id !== id) { this._close(id); this.done = name; this.say({ state: opened.peak > 1e-3 ? 'still' : 'empty', outline: opened.outline }); return; }
    }
    this.done = name;
    await this._song(song, stretch, id, over);
  }

  _show(status) { const { shown } = this; this.shown = status; this.say(status); if (shown) this._close(shown.id); }
  _close(id) { this.hands?.all('close', { id }).catch(() => {}); }

  /** Last, because it takes longest and nobody waits for it: does the song go over? */
  async _song(song, stretch, id, over) {
    const turn = this.song = {}, master = this.at[0] === 'master', { held, volume, name, hear: all } = around(song, this.at);
    if (held) { if (!over()) this.say({ ...this.status, held: true, over: null, mix: name }); return; }
    const kept = known.get(this.status.name), mix = master ? null : kept?.mix?.name === name ? kept.mix.x : (await all(stretch)).x;
    if (over() || this.shown?.id !== id || this.song !== turn) return;
    if (kept) kept.mix = { name, x: mix };
    const before = await this.hands.all('among', { id, x: mix || this._silent(), volume, alone: master });
    if (!over() && this.shown?.id === id && this.song === turn) this.say({ ...this.status, over: before, held: false, mix: name });
  }
  _silent() { const { whole } = known.get(this.status.name); return whole.x; }

  // ---- questions of the window. Asked of what is shown, which may be the old song while a new one is listened to

  get current() { return this.status.state === 'ready' ? this.status : this.status.old || null; }
  async _ask(task, data) { const { shown } = this; if (!shown || !this.hands || this.gone) return null; try { return await this.hands.any(task, { id: shown.id, ...data }); } catch (error) { if (this.gone || this.shown !== shown) return null; throw error; } }
  look(settings) { return this._ask('look', { settings: clean(settings) }); }
  picture(who, settings, { before, after, columns }) { return this._ask('picture', { who, settings: clean(settings), before, after, columns }); }

  /** Where hits have to end so that they do not take the song over: see `hold` of the engine's measurements */
  hold(settings) { return this._ask('hold', { settings: clean(settings) }); }

  /** ms after a hit at which its tail ends with this setting, whatever the other sounds are set to */
  async ends(who, own, top) { const answer = await this._ask('curve', { who, top, own, list: [['tail', own.tail]] }); return answer?.[0][3] ?? null; }

  answer(who, top) { return this.shown ? answers.get(`${this.shown.name}|${who}|${top}`) || null : null; }
  /** Learns how a sound answers to its settings: once per sound */
  async learn(who, top) {
    const { shown, hands } = this;
    if (!shown || !hands) return null;
    const key = `${shown.name}|${who}|${top}`, free = answers.get(`${shown.name}|${who}|24`), list = free && top !== 24 ? TRIED.filter(([name]) => name === 'attack') : TRIED;
    if (answers.has(key)) return answers.get(key);
    try {
      const parts = await Promise.all(hands.list.map((hand, i) => hand.run('curve', { id: shown.id, who, top, list: list.filter((_, j) => j % hands.list.length === i) })));
      const heard = [...parts.flat(), ...(list === TRIED ? [] : free.heard.filter(([name]) => name !== 'attack'))], facts = shown.facts[who] || this.status.facts?.[who];
      return remember(answers, key, { ...answerOf(heard, facts?.was ?? 0), heard }, 80);
    } catch (error) { if (this.gone || this.shown !== shown) return null; throw error; }
  }
}

const studies = new Map();
export function studyOf(at) {
  if (!studies.has(at[1])) studies.set(at[1], new Study(at));
  const study = studies.get(at[1]);
  study.at = at; // an effect that was moved to another channel keeps its id
  while (studies.size > 8) { const [id, old] = studies.entries().next().value; if (old.views.size) break; studies.delete(id); }
  return study;
}
export const forgetStudies = () => { studies.clear(); known.clear(); answers.clear(); };
