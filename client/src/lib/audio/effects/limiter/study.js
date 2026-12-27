/**
 * Listens to the song for the window of a Limiter and measures what the engine makes of it, in the background. It starts with
 * the window and ends with it; what was measured stays at hand, so that opening it again costs nothing.
 *
 * Everything it finds follows from the project alone. Nothing is measured while the song plays, so nothing pumps, and a file is
 * what was heard. It moves the Limiter once, when a new one has heard the song for the first time, and never again.
 *
 * status: { state, … }
 *   'listening' { share, before?, old?, same? }  before: how the song arrives, as soon as that is known; old: what was ready before; same: only the settings are new
 *   'ready'     { notes, points, before, advice, hits, peaks, bars, length, line, song, moved, outside, channel }
 *   'empty' | 'short' | 'long' | 'quiet' { before } | 'failed'
 */
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { openWorkshop } from '../workshop.js';
import { RATE, barsOf, hitsOf, isLoading, isLong, isShort, isSilent, movesOf, partFor, render, songNow } from './listen.js';
import { DEFAULTS, LEAST, MOST, advise, clean, cutAt, cutTo, gainsFor, hardest, isQuiet, levelsFor, pointAt, stickingOut, toneOf } from './rules.js';

const NOTICE = 200; // ms until a change is looked at: a drag is many changes
const PATIENCE = 1000; // ms without another change until the song is rendered again
const RETRY = 1200; // ms until sounds that are still loading are asked for again
const RETRIES = 25;
const IDLE = 5000; // ms of rest before it asks which channel takes the room: that is a render of its own
const KEEP = 8;

const known = new Map(); // what was measured: name of the sound and tone -> { before, points, hits, peaks, length }
const remember = (map, key, value, keep = KEEP) => { map.delete(key); map.set(key, value); while (map.size > keep) map.delete(map.keys().next().value); return value; };
const channels = new Map(); // name of the sound -> the channel that takes the room, or null
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const effectOf = ([trackId, effectId]) => useMixerStore.getState().mixerTracks.find((t) => t.id === trackId)?.insertEffects?.find((fx) => fx.id === effectId);

/** Several workers that share the points of one song */
class Crew {
  constructor() {
    const cores = globalThis.navigator?.hardwareConcurrency || 4;
    this.shared = typeof SharedArrayBuffer !== 'undefined' && globalThis.crossOriginIsolated;
    this.hands = Array.from({ length: Math.max(1, Math.min(this.shared ? 6 : 3, cores >> 1)) }, () => openWorkshop('/worklets/limiter/limiter.worker.js'));
    this.count = 0;
  }

  /** Gives every hand the sound. @returns {{ id, before, hits, peaks }} */
  async open(sound, hits, { find, notes }) {
    const id = ++this.count, own = this.shared ? sound.map((x) => { const y = new Float32Array(new SharedArrayBuffer(x.length * 4)); y.set(x); return y; }) : sound;
    const [{ hits: found, peaks, ...before }] = await Promise.all(this.hands.map((hand, i) => hand.run('open', { id, sound: own, rate: RATE, hits, find, notes, tell: i === 0 })));
    return { id, before, hits: found, peaks };
  }

  /** One result for every setting; `onEach` after each of them, `stopped` ends it early */
  async points(id, list, { before, notes, moves = null }, onEach = null, stopped = () => false) {
    const out = [];
    let next = 0, done = 0;
    await Promise.all(this.hands.map(async (hand) => { while (next < list.length && !stopped()) { const i = next++; out[i] = await hand.run('point', { id, settings: list[i], before, notes, moves }); onEach?.(++done / list.length); } }));
    return out;
  }

  first(task, data) { return this.hands[0].run(task, data); }
  close(id) { this.hands.forEach((hand) => hand.running && hand.run('close', { id }).catch(() => {})); }
  stop() { this.hands.forEach((hand) => hand.stop()); }
}

export class Study {
  constructor(at) {
    this.at = at;
    this.notes = at[0] !== 'master';
    this.status = { state: 'listening', share: 0 };
    this.views = new Set();
    this.sound = null; // { name, x, id, … }: what the crew holds
  }

  watch(view) {
    this.views.add(view);
    if (this.views.size === 1) this._begin();
    return () => { this.views.delete(view); if (!this.views.size) this._end(); };
  }

  say(status) { this.status = status; this.views.forEach((view) => view()); }

  _begin() {
    this.gone = false;
    const later = () => { clearTimeout(this.timer); this.timer = setTimeout(() => this._look(), NOTICE); };
    const when = (store, pick) => store.subscribe((state, old) => { if (pick(state).some((v, i) => v !== pick(old)[i])) later(); });
    this.stops = [
      when(useArrangementStore, (s) => [s.patterns, s.activePatternId, s.arrangementClips, s.arrangementTracks]),
      when(usePlaybackStore, (s) => [s.bpm]),
      when(useInstrumentsStore, (s) => [s.instruments]),
      when(useMixerStore, (s) => [s.mixerTracks, s.mutedChannels, s.monoChannels]),
    ];
    this.tries = 0;
    this._look(true);
  }

  _end() {
    this.gone = true;
    clearTimeout(this.timer);
    clearTimeout(this.idle);
    this.stops.forEach((stop) => stop());
    this.crew?.stop();
    this.crew = this.sound = this.wanted = null;
  }

  /** What the project says now. A change of the song is told at once, and heard a moment later. */
  _look(first = false) {
    const fx = effectOf(this.at);
    if (this.gone || !fx) return;
    const settings = clean(fx.settings);
    let song, part;
    try { song = songNow(); part = partFor(song, this.at); } catch (error) { console.warn('Limiter could not read the song:', error); this.say({ state: 'failed' }); return; }
    const key = `${part.name}|${toneOf(settings, this.notes)}`, moving = movesOf(song, this.at, settings, 1), outside = this._outside(settings);
    this.settings = settings;
    this.now = { song, part, key, name: part.name };
    if (isSilent(part)) { this.wanted = null; this.say({ state: 'empty' }); return; }
    if (isShort(song) || isLong(song)) { this.wanted = null; this.say({ state: isShort(song) ? 'short' : 'long' }); return; }
    // Moved further than was measured, by undo or by a preset
    const { state, points } = this.status, axis = this.notes ? 'level' : 'gain', here = this.notes ? cutAt(settings) : settings.gain, beyond = state === 'ready' && points && !(this.notes ? here > points[0].level || here >= points.at(-1).level - 0.1 : here >= points[0][axis] - 0.1 && here <= points.at(-1)[axis] + 0.1);
    if (beyond) { known.delete(key); this.wanted = null; }
    if (this.wanted === key && this.status.state !== 'failed') {
      if (this.status.state === 'ready') this._around(outside, moving);
      return;
    }
    this.wanted = key;
    const kept = known.get(key);
    if (kept) { remember(known, key, kept); this._ready(kept); return; }
    this.say({ state: 'listening', share: 0, same: this.sound?.name === part.name, old: state === 'ready' ? this.status : this.status.old });
    this._listen(first || this.sound?.name === part.name ? 0 : PATIENCE);
  }

  /** Only the latest song counts; a render that has begun is let finish, two at once would slow down the studio. */
  _listen(patience) {
    this.asked = Date.now() + patience;
    if (this.busy) return;
    this.busy = (async () => {
      while (!this.gone && this.wanted && this.status.state === 'listening') {
        const rest = this.asked - Date.now();
        if (rest > 0) { await wait(rest); continue; }
        const { wanted } = this;
        try { if (await this._study(wanted)) break; } catch (error) {
          if (this.gone) break;
          if (wanted === this.wanted) { console.warn('Limiter could not listen to the song:', error); this.say({ state: 'failed' }); break; }
        }
      }
      this.busy = null;
    })();
  }

  retry() { this.wanted = null; this.tries = 0; this._look(true); }

  /** The crew holds the sound of `name`. Rendered again when it was let go. */
  async _hold(now, onShare) {
    if (this.sound?.name === now.name) return this.sound;
    const x = await render(now.song, now.part, onShare);
    if (this.gone) return null;
    this.crew ||= new Crew();
    if (this.sound) this.crew.close(this.sound.id);
    this.sound = null;
    const hits = this.notes ? [] : hitsOf(now.song, now.part), find = this.notes || !hits.length, held = await this.crew.open(x, hits.map(({ at }) => at), { find, notes: this.notes });
    if (this.gone) return null;
    this.sound = { name: now.name, x, id: held.id, before: held.before, peaks: held.peaks, hits: find ? held.hits.map((at) => ({ at, kind: this.notes ? 'note' : 'hit' })) : hits };
    return this.sound;
  }

  /** @returns whether it is finished */
  async _study(key) {
    const { now, settings, notes } = this, stopped = () => this.gone || this.wanted !== key, share = (part) => { if (!stopped()) this.say({ ...this.status, state: 'listening', share: part }); };
    if (isLoading(now.part) && this.tries++ < RETRIES) { await wait(RETRY); this._look(); return false; }
    const rendered = this.sound?.name === now.name, sound = await this._hold(now, (part) => share(0.6 * part));
    if (stopped()) return false;
    const { before, hits, peaks } = sound;
    if (before.loudness <= -69) { this.say({ state: 'empty' }); return true; }
    if (!notes && isQuiet(before, settings)) { this.say({ state: 'quiet', before }); return true; }
    this.say({ ...this.status, state: 'listening', share: rendered ? 0 : 0.6, before });
    const list = notes ? levelsFor(before, peaks, settings).map((level) => ({ level, ...settings, ...cutTo(settings, level) })) : gainsFor(before, settings).map((gain) => ({ ...settings, gain }));
    const points = await this.crew.points(sound.id, list, { before, notes }, (part) => share((rendered ? 0 : 0.6) + (rendered ? 1 : 0.4) * part), stopped);
    if (stopped()) return false;
    if (notes) points.forEach((point, i) => { point.level = list[i].level; });
    this._ready(remember(known, key, { before, points, hits, peaks }));
    return true;
  }

  _ready({ before, points, hits, peaks }) {
    const { song } = this.now, { notes, settings } = this, fx = effectOf(this.at), moving = movesOf(song, this.at, settings, 1), outside = this._outside(settings);
    const advice = notes ? stickingOut(peaks) : advise(points);
    this.say({ state: 'ready', notes, before, points, hits, peaks, advice, bars: barsOf(song), length: before.length, line: song.line, song, moved: null, moves: Boolean(moving), outside, channel: channels.get(this.now.name) || null });
    // A new one goes to its place. This belongs to adding it and is no step of its own
    if (fx?.settings?.placed === false) this.onPlace?.(moving || !advice ? {} : notes ? cutTo(settings, advice.level) : { gain: advice.gain });
    this._around(outside, moving);
  }

  /** What stands behind it, and whether the song moves it: heard on top of what was measured. */
  _outside(settings) {
    const { mixerTracks } = useMixerStore.getState(), track = mixerTracks.find((t) => t.id === this.at[0]), chain = track?.insertEffects || [], after = chain.slice(chain.findIndex((fx) => fx.id === this.at[1]) + 1);
    const loud = (fx) => fx.type === 'Maximizer' || fx.type === 'Limiter', next = after.find((fx) => loud(fx) && !fx.bypass) || after.find((fx) => fx.id === this.off), other = after.find((fx) => !fx.bypass && !loud(fx));
    if (this.notes) return { next: null, volume: 0, after: null };
    return { next: next ? { id: next.id, type: next.type, off: Boolean(next.bypass), settings: next.settings, direct: after.filter((fx) => !fx.bypass)[0]?.id === next.id, louder: null } : null, volume: Number(track?.volume) || 0, after: other?.type || null, gain: settings.gain };
  }

  _around(outside, moving) {
    const { status } = this, news = JSON.stringify([outside, moving ? [...this.now.song.plan.values()].filter(({ target }) => target.effectId === this.at[1]) : null, moving && this.settings]);
    if (status.state !== 'ready' || (news === this.around && status.outside)) return;
    const same = this.around && status.outside?.next && outside.next && JSON.stringify([status.outside.gain, status.outside.next.settings]) === JSON.stringify([outside.gain, outside.next.settings]);
    this.around = news;
    if (same) outside.next.louder = status.outside.next.louder;
    this.say({ ...status, outside, moves: Boolean(moving), moved: moving ? status.moved : null });
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this._extra(news).catch((error) => { if (!this.gone) console.warn('Limiter:', error); }), 150);
  }

  /** Answers that take longer and that nobody waits for */
  async _extra(news) {
    const { now, settings, notes } = this, over = () => this.gone || this.around !== news || this.status.state !== 'ready';
    if (this.status.moves) {
      const sound = await this._hold(now);
      if (over() || !sound) return;
      const [point] = await this.crew.points(sound.id, [settings], { before: sound.before, notes, moves: movesOf(now.song, this.at, settings, sound.x[0].length) });
      if (over()) return;
      this.say({ ...this.status, moved: point });
    }
    const { next } = this.status.outside;
    if (next?.direct && !next.off && next.louder === null) {
      const sound = await this._hold(now);
      if (over() || !sound) return;
      const louder = await this.crew.first('behind', { id: sound.id, settings, next: { type: next.type, settings: next.settings } });
      if (over()) return;
      this.say({ ...this.status, outside: { ...this.status.outside, next: { ...next, louder } } });
    }
    if (!notes) await this._channel(now, settings, over);
  }

  /** Which channel takes the room? The one whose hits lose most, if the song really gets louder with it 3 dB down. */
  async _channel(now, settings, over) {
    if (channels.has(now.name)) return;
    await wait(IDLE);
    while (!over() && usePlaybackStore.getState().isPlaying) await wait(1000); // rendering is work, and playing comes first
    if (over()) return;
    const { points, hits, advice, before } = this.status, far = pointAt(points, 'gain', Math.min(points.at(-1).gain, advice.gain + 2)), kind = hardest(far, hits), track = hits.find((hit) => hit.kind === kind && hit.track)?.track;
    if (!advice.reason || !track || track === 'master') { channels.set(now.name, null); return; }
    const part = partFor(now.song, this.at, { quieter: track }), x = await render(now.song, part);
    if (over()) return;
    const held = await this.crewOrNew().open(x, hits.map(({ at }) => at), {}), list = [-1, 0, 1, 2, 3, 4.5].map((d) => ({ ...settings, gain: Math.min(MOST, Math.max(LEAST, advice.gain + d)) }));
    const less = await this.crew.points(held.id, list, { before: held.before }, null, over);
    this.crew?.close(held.id);
    if (over()) return;
    const freed = advise(less).loudness - advice.loudness, name = useMixerStore.getState().mixerTracks.find((t) => t.id === track)?.name || track;
    remember(channels, now.name, { id: track, name, freed }); // whether that is worth a word is up to rules.js
    this.say({ ...this.status, before, channel: channels.get(now.name) });
  }

  crewOrNew() { this.crew ||= new Crew(); return this.crew; }

  /** Two bars from near: { arriving, tops, cut }, with these settings */
  async near(from, to, settings) {
    const { now } = this, sound = await this._hold(now);
    if (!sound || this.gone) return null;
    return this.crew.first('near', { id: sound.id, from, to, settings: clean(settings), moves: movesOf(now.song, this.at, clean(settings), sound.x[0].length) });
  }
  /** Their sound as it arrives here, to be played */
  async passage(from, to) { const sound = await this._hold(this.now); return sound && !this.gone ? { x: sound.x.map((side) => side.slice(from, to)), rate: RATE } : null; }

  /** Switched off from here: it is offered back */
  setOff(id) { this.off = id; }
}

const studies = new Map();
export function studyOf(at) {
  if (!studies.has(at[1])) studies.set(at[1], new Study(at));
  const study = studies.get(at[1]);
  while (studies.size > 12) { const [id, old] = studies.entries().next().value; if (old.views.size) break; studies.delete(id); }
  return study;
}
export const forgetStudies = () => { studies.clear(); known.clear(); channels.clear(); };
export { DEFAULTS, cutAt };
