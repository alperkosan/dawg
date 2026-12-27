/**
 * Buğu in a mixer insert, live and in a render.
 *
 * The processor does what can be done on the way through. This object gives it what comes from elsewhere: the recipe of the
 * sound, where notes, phrases and bars are, the breaths, the air and the levels. Live it follows the stores; a render
 * hands it the song once and waits for it (readyForRender). Both go through the same lines, so a file is what was heard.
 *
 * Nothing here is a setting. What a project keeps are plain values, see sounds.js; `fit` among them is the level measured
 * on the melody, kept so that the same project is always equally loud.
 */
import { BaseEffect } from '../BaseEffect.js';
import { followInsert, isOffline, movingTempo, renderSong, songTiming } from '../songTempo.js';
import { averageOf } from './levels.js';
import { levelsFor, shares } from './mix.js';
import { material, phraseId, rawPhrases, trackOf, voiceOf } from './raw.js';
import { slowed } from './reading.js';
import { layOut, listOf, playersOf, scoreFor } from './song.js';
import { DEFAULTS, resolve } from './sounds.js';
import { turned } from './turning.js';
import { airOf, workshop } from './workshop.js';

const NAME = 'bugu-processor';
const USUAL = -23; // LUFS, until the melody has been measured
const LISTEN = 6; // seconds of a sound without notes that tell how loud it is
const TEMPOS = 12; // per octave: where the song moves the tempo, a breath is made at the nearest of these. It is at most 3 % too long or too short

const usable = (fit) => Boolean(fit && Number.isFinite(fit.loudness) && Array.isArray(fit.pairs) && fit.pairs.length === 15 && fit.pairs.every(Number.isFinite));
const soundFor = (S) => ({ key: S.key, id: S.id, family: `${S.id}|${S.take}`, recipe: S.recipe });
const renders = new WeakMap(); // offline context -> effects that wait for their song

/** Before an offline context starts: every Buğu in it gets its notes, breaths and levels. */
export async function readyForRender(context) {
  const waiting = renders.get(context) || [];
  renders.delete(context);
  await Promise.all(waiting.map((effect) => effect.prepare(renderSong(context))));
}

export class BuguEffect extends BaseEffect {
  constructor(context, settings = null, place = null) {
    super(context, 'bugu', 'Bugu');
    this.values = { ...DEFAULTS, ...settings };
    this.at = place; // [track, effect]
    this.fits = new Map();
    this.sent = {};
    this.posted = new Set();
    this.asked = new Set(); // breaths on their way
    this.views = new Set();
    this.status = { breath: 'none' };
    this.workletNode = null;
    if (isOffline(context)) renders.set(context, [...(renders.get(context) || []), this]);
    else {
      const S = this._now();
      this._make({ sound: soundFor(S), levels: this._levels(S) });
      this.sent = { key: S.key, levels: JSON.stringify(this._levels(S)) };
      this.unfollow = followInsert(this, (clock) => {
        const tempo = movingTempo();
        if (tempo !== (this.sent.tempo ?? null)) { this.sent.tempo = tempo; this._post({ type: 'tempo', tempo }); }
        this._post({ type: 'clock', clock });
      });
      this._air(S);
      if (place) this.settle(...place);
    }
  }

  _make(bugu) {
    try {
      const node = new AudioWorkletNode(this.context, NAME, {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', processorOptions: { bugu },
      });
      node.parameters?.get('wet')?.setValueAtTime(this._now().wet, this.context.currentTime);
      this.inputNode.connect(node);
      node.connect(this.outputNode);
      this.workletNode = node;
    } catch (error) {
      console.error('Buğu could not start, the sound passes unchanged:', error);
      this.inputNode.connect(this.outputNode);
    }
  }

  get port() { return this.workletNode?.port || null; }

  _post(message) { this.port?.postMessage(message); }

  // ---- settings

  _now() { return resolve(this.trying ? { ...this.values, sound: this.trying } : this.values); }

  /** Another sound for as long as the pointer rests on it. It is heard, but it is no setting. */
  attempt(id) {
    if ((id || null) === (this.trying || null)) return;
    this.trying = id || null;
    this._turn();
  }

  updateParameter(name, value) {
    this.values = { ...this.values, [name]: value?.value ?? value };
    if (name === 'wet') this.workletNode?.parameters?.get('wet')?.setTargetAtTime(this._now().wet, this.context.currentTime, 0.02);
    // Several settings arrive one after the other: a preset, an undo
    if (!this.turning) { this.turning = true; queueMicrotask(() => { this.turning = false; if (!this.gone) this._turn(); }); }
    return true;
  }

  setParametersState(settings) { for (const [name, value] of Object.entries(settings || {})) this.updateParameter(name, value); }

  getParametersState() { return this.values; }

  /** Settings have changed: what the processor can take at once, it gets at once. */
  _turn() {
    const S = this._now(), levels = this._levels(S), text = JSON.stringify(levels);
    if (S.key !== this.sent.key) {
      this.score = this._score(S);
      this._post({ type: 'sound', sound: soundFor(S), levels, score: this.score });
      this.sent.key = S.key;
      this.sent.score = JSON.stringify(this.score);
      this._air(S);
      this._breaths(S);
      this._measure(S);
    } else {
      if (text !== this.sent.levels) this._post({ type: 'levels', levels });
      this._sendScore(S);
    }
    this.sent.levels = text;
    this.sent.moved = null;
    if (this.dials) this.move(this.dials);
  }

  /**
   * The song turns dials: { distance, 'colour.heat', … } (see turning.js), or null once it has stopped. They are heard, but they
   * are no settings: nothing is measured again, and the breaths stay as they were made.
   */
  move(dials) {
    this.dials = dials;
    const base = this._now(), S = this._heard(base), message = { type: 'sound', sound: soundFor(S), levels: levelsFor(S, this._fit(base)) }, text = JSON.stringify(message);
    if (text === this.sent.moved) return;
    this.sent.moved = text;
    this._post(message);
  }

  /** The sound as it is heard: with the dials where the song has them. */
  _heard(S) { return this.dials ? turned(this.trying ? { ...this.values, sound: this.trying } : this.values, this.dials) : S; }

  // ---- level

  _fit(S) {
    const kept = this.values.fit, held = this.fits.get(S.key) || (usable(kept) && kept.key === S.key ? kept : null);
    if (held) return held;
    return { loudness: this.loudness ?? (Number.isFinite(kept?.loudness) ? kept.loudness : USUAL), ...averageOf(S) };
  }

  _levels(S) { return levelsFor(S, this._fit(S)); }

  /** Once per sound, then it stays: a level that followed the music would pump. */
  async _measure(S) {
    if (this.fits.has(S.key) || (usable(this.values.fit) && this.values.fit.key === S.key)) return;
    const { stage } = this;
    if (!stage) return;
    try {
      if (!stage.channel) { this._listen(); return; }
      this.stuff ||= material(stage.song, stage.place);
      const stuff = await this.stuff;
      if (!stuff) { this.stuff = null; return; }
      const { bpm, rate } = stage.place, laid = layOut({ clips: [{ patternId: stuff.patternId, startTime: -stuff.beat }], patterns: stage.song.patterns, bpm }, [stage.channel.id]);
      this._keep(S, await this._fitOn(S, stuff.x, bpm, rate, laid));
    } catch (error) { this.stuff = null; console.warn('Buğu could not measure this melody:', error); }
  }

  _fitOn(S, x, bpm, rate, laid = { strokes: [], chords: [] }) {
    const { slow } = S.recipe.motion, last = (x[0].length / rate) * (bpm / 60), move = (list) => list.map((b) => (slow ? slowed(b, slow) : b)).filter((b) => b !== null && b >= 0 && b < last);
    return workshop.run('fit', { x, rate, bpm, recipe: S.recipe, mix: shares(S), strokes: move(laid.strokes), chords: move(laid.chords) });
  }

  _keep(S, fit) {
    if (!fit || this.gone) return;
    this.loudness = fit.loudness;
    const kept = { key: S.key, ...fit };
    this.fits.set(S.key, kept);
    const now = this._now();
    if (now.key !== S.key) return;
    if (this.trying) { this._turn(); return; }
    this.values = { ...this.values, fit: kept };
    this._turn();
    this.onFit?.(kept);
  }

  /** No notes to read: a recording or a live keyboard. A few seconds of what arrives have to do. */
  _listen() {
    if (this.hearing || !this.port || this.fits.size || usable(this.values.fit)) return;
    const { port } = this, rate = this.context.sampleRate, parts = [];
    let frames = 0;
    const receive = ({ data }) => {
      if (data.type !== 'insertInput') return;
      const half = data.data.length / 4, l = data.data.slice(0, data.used), r = data.data.slice(half, half + data.used);
      if (!frames && !l.some((v) => Math.abs(v) > 1e-3) && !r.some((v) => Math.abs(v) > 1e-3)) return;
      parts.push([l, r]);
      frames += data.used;
      if (frames < LISTEN * rate) return;
      this.hearing();
      const x = [0, 1].map((c) => { const y = new Float32Array(frames); let at = 0; for (const p of parts) { y.set(p[c], at); at += p[c].length; } return y; });
      const S = this._now(), bpm = songTiming(this.context).bpm || 120;
      this._fitOn(S, x, bpm, rate).then((fit) => this._keep(S, fit)).catch(() => {});
    };
    port.addEventListener('message', receive);
    port.start?.();
    this._post({ type: 'listenInput', on: true });
    this.hearing = () => { port.removeEventListener('message', receive); this._post({ type: 'listenInput', on: false }); this.hearing = null; };
  }

  // ---- the song

  _air(S) {
    if (this.sent.air === S.id) return;
    this.sent.air = S.id;
    airOf(S.id, this.context.sampleRate).then((data) => { if (this.sent.air === S.id && !this.gone) this._post({ type: 'air', id: S.id, data }); }).catch(() => { this.sent.air = null; });
  }

  /** Who plays here, and where: everything that does not depend on the chosen sound. */
  _stage(song) {
    const [trackId, effectId] = this.at || [], bpm = song.bpm, rate = this.context.sampleRate;
    const { channels, audio, bus } = playersOf(trackId, song), track = trackOf(song.tracks, trackId);
    const laid = layOut(song, channels.map((c) => c.id), this.values.wiped || {});
    // The breath is made of the one melody that plays here. With anything else in the insert it would be a lie.
    const reason = bus ? 'bus' : audio ? 'audio' : channels.length > 1 ? 'several' : !channels.length ? 'none' : null;
    const channel = reason ? null : channels[0], voice = channel && track ? voiceOf(channel, track, effectId, bpm, rate) : null;
    if (voice) for (const p of laid.phrases) p.id = phraseId(voice, song.patterns[p.patternId], channel, p.local, bpm);
    if (voice !== this.stage?.place?.voice) this.stuff = null;
    return { song, laid, channel: voice ? channel : null, reason, channels, place: { channel, track, effectId, bpm, rate, voice }, breaths: new Map() };
  }

  /** A breath lasts as many beats as its sound says, at the tempo that leads to its phrase: gives the phrase that tempo and the name of its breath. */
  _breathOf(S, phrase) {
    const { song, channel, place, breaths } = this.stage, { tempo } = song, { slow } = S.recipe.motion, { beats = 0.5 } = S.recipe.breath;
    const at = slow ? slowed(phrase.beat, slow) : phrase.beat;
    if (!tempo || at === null) return phrase.id;
    const bpm = place.bpm * 2 ** (Math.round(TEMPOS * Math.log2((60 * beats) / tempo.secondsBetween(at - beats, at) / place.bpm)) / TEMPOS), name = `${phrase.patternId}|${phrase.local}|${bpm}`;
    if (!breaths.has(name)) breaths.set(name, phraseId(voiceOf(channel, place.track, place.effectId, bpm, place.rate), song.patterns[phrase.patternId], channel, phrase.local, bpm));
    phrase.bpm = bpm;
    return (phrase.id = breaths.get(name));
  }

  _score(S) {
    const { stage } = this;
    if (!stage) return { strokes: [], chords: [], breaths: [], wiped: [] };
    return scoreFor(stage.laid, S.recipe.motion.slow, (p) => (stage.channel && !S.off.breath && this._breathes(S, p) ? this._breathOf(S, p) : null));
  }

  /** Every, every second or every third phrase of its pattern. */
  _breathes(S, phrase) {
    const every = Math.max(1, Math.round(S.recipe.breath.every ?? 1));
    if (every === 1) return true;
    const own = [...new Set(this.stage.laid.phrases.filter((p) => p.patternId === phrase.patternId).map((p) => p.local))].sort((a, b) => a - b);
    return own.indexOf(phrase.local) % every === 0;
  }

  _sendScore(S) {
    const score = this._score(S), text = JSON.stringify(score);
    if (text === this.sent.score) return false;
    this.score = score;
    this.sent.score = text;
    this._post({ type: 'score', score });
    this._breaths(S);
    return true;
  }

  /** The breaths that are asked for and not there yet: raw sound first, then the worker. */
  async _breathsFor(S, phrases) {
    const { song, place } = this.stage, { input } = this._levels(S), made = [];
    for (const bpm of new Set(phrases.map((p) => p.bpm ?? place.bpm))) {
      const raw = await rawPhrases(phrases.filter((p) => (p.bpm ?? place.bpm) === bpm), song.patterns, { ...place, bpm });
      made.push(...await workshop.run('swells', { phrases: raw, recipe: S.recipe, rate: place.rate, bpm, input }));
    }
    return made;
  }

  async _breaths(S) {
    const wanted = new Set(this.score?.breaths.map((b) => b.id)), old = [...this.posted].filter((id) => id.startsWith(`${S.key}\n`));
    const forget = old.map((id) => id.slice(S.key.length + 1)).filter((id) => !wanted.has(id));
    if (forget.length) { this._post({ type: 'swell', sound: S.key, forget }); forget.forEach((id) => this.posted.delete(`${S.key}\n${id}`)); }
    const seen = new Set(), missing = (this.stage?.laid.phrases || []).filter((p) => wanted.has(p.id) && ![this.posted, this.asked].some((set) => set.has(`${S.key}\n${p.id}`)) && !seen.has(p.id) && seen.add(p.id));
    const names = missing.map((p) => `${S.key}\n${p.id}`);
    this._say({ breath: this.stage?.reason || (S.off.breath ? 'off' : wanted.size ? (missing.length || this.asked.size ? 'making' : 'ready') : 'none') });
    if (!missing.length) return;
    const turn = this.making = {};
    names.forEach((name) => this.asked.add(name));
    try {
      const made = await this._breathsFor(S, missing);
      if (this.gone || this._now().key !== S.key) return;
      for (const { id, swell } of made) { this._post({ type: 'swell', sound: S.key, id, swell }); this.posted.add(`${S.key}\n${id}`); }
      // Only the last two sounds stay with the processor
      const keys = [...new Set([...this.posted].map((id) => id.slice(0, id.lastIndexOf('\n'))))];
      for (const key of keys.slice(0, -2)) if (key !== S.key) for (const id of [...this.posted]) if (id.startsWith(`${key}\n`)) this.posted.delete(id);
      names.forEach((name) => this.asked.delete(name));
      if (this.making === turn) this._say({ breath: 'ready' });
    } catch (error) {
      console.warn('Buğu plays without its breath:', error);
      if (this.making === turn) this._say({ breath: 'failed' });
    } finally { names.forEach((name) => this.asked.delete(name)); }
  }

  // ---- live

  /** Called when the insert knows its place. Without the stores of the studio (plugin lab, tests) it simply plays. */
  settle(trackId, effectId) {
    if (this.follower || isOffline(this.context)) return;
    this.at = [trackId, effectId];
    this.follower = import('./live.js').then(({ follow }) => { if (!this.gone) this.unlink = follow(this); }).catch((error) => console.warn('Buğu cannot follow the song:', error));
  }

  /** The song has changed. */
  hear(song) {
    if (this.gone) return;
    this.stage = this._stage(song);
    const S = this._now();
    if (!this._sendScore(S)) this._breaths(S);
    this._measure(S);
    this._say({ names: this.stage.channels.map((c) => c.name || '') });
  }

  _say(news) {
    const next = { ...this.status, ...news };
    if (JSON.stringify(next) === JSON.stringify(this.status)) return;
    this.status = next;
    this.views.forEach((view) => view(next));
  }

  /** For the window: { breath: 'ready' | 'making' | 'off' | 'none' | 'several' | 'audio' | 'bus' | 'failed', names }. */
  watch(view) { this.views.add(view); view(this.status); return () => this.views.delete(view); }

  // ---- render

  async prepare(song) {
    const S = this._now();
    let swells = [], airs = {}, score;
    if (song && this.at) {
      this.stage = this._stage({ ...song, instruments: listOf(song.instruments) });
      this.score = score = this._score(S);
      await this._measure(S);
      const ids = new Set(score.breaths.map((b) => b.id));
      const phrases = [...new Map(this.stage.laid.phrases.filter((p) => ids.has(p.id)).map((p) => [p.id, p])).values()];
      if (phrases.length) try { swells = (await this._breathsFor(S, phrases)).map(({ id, swell }) => [id, swell]); } catch (error) { console.warn('Buğu renders without its breath:', error); }
    }
    if (S.air) try { airs = { [S.id]: await airOf(S.id, this.context.sampleRate) }; } catch { /* a render without it is still the song */ }
    const { bpm, sync } = songTiming(this.context, this.at);
    const first = this._heard(S);
    this._make({ ready: true, sound: soundFor(first), levels: levelsFor(first, this._fit(S)), score, swells, airs, ...(song?.tempo && { tempo: song.tempo }), clock: song && bpm ? { ...sync, bpm, bar: 4, start: 0, end: null } : null });
  }

  reset() { this._post({ type: 'reset' }); }

  disconnect(destination) {
    if (destination) { super.disconnect(destination); return; }
    this.gone = true;
    this.unfollow?.();
    this.unlink?.();
    this.hearing?.();
    this.views.clear();
    this._post({ type: 'remove' });
    this.workletNode?.disconnect();
    super.disconnect();
  }
}
