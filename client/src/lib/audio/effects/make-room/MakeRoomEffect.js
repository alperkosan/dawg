/**
 * Yer aç in a mixer insert, live and in a render.
 *
 * The processor makes the room. This object tells it how much, and which hits it will meet: it listens to the whole song in
 * the background (material.js), lets the solver decide in a worker, and does it again whenever something about it changes.
 * What a person set by hand stays; see settings.js for what a project keeps.
 *
 * A render gets the settings the studio had, and the hits the studio knew, so a file is what was heard.
 */
import { BaseEffect } from '../BaseEffect.js';
import { isOffline, renderSong } from '../songTempo.js';
import { openWorkshop } from '../workshop.js';
import { outputBusOf } from '../../mixerRoutes.js';
import { candidatesFor, kickInside, pickKicks } from './kicks.js';
import { byId, emptyRenders, passagesOf, soundOf, sourceOf } from './material.js';
import { clean } from './settings.js';

const NAME = 'make-room-processor';
export const workshop = openWorkshop('/worklets/make-room/make-room.worker.js');

const live = new Map(); // place in the mixer -> the running effect
const renders = new WeakMap(); // offline context -> effects that wait for their song
const FROM_SOLVER = ['top', 'bottom', 'hit', 'align'];

/** Before an offline context starts: every Yer aç in it knows its hits. */
export async function readyForRender(context) {
  const waiting = renders.get(context) || [];
  renders.delete(context);
  await Promise.all(waiting.map((effect) => effect.prepare(renderSong(context))));
}

/** What a channel still passes behind its effects: its fader and those of its groups, as a factor. */
function downstream(tracks, id) {
  let gain = 1;
  for (const seen = new Set(); id && id !== 'master' && !seen.has(id); id = outputBusOf(tracks[id])) { seen.add(id); gain *= tracks[id]?.gain ?? 1; }
  return gain;
}

export class MakeRoomEffect extends BaseEffect {
  constructor(context, settings = null, place = null) {
    super(context, 'make-room', 'MakeRoom');
    this.values = clean(settings);
    this.keyNode = context.createGain(); // the kicks arrive here, see MixerInsert.setKeys
    this.at = place; // [track, effect]
    this.level = 1;
    this.known = null;
    this.views = new Set();
    this.takes = new Set(); // names of what the worker keeps for it
    this.held = [];
    this.making = new Set();
    this.status = { state: 'listening', kicks: [], candidates: [] };
    this.workletNode = null;
    if (isOffline(context)) renders.set(context, [...(renders.get(context) || []), this]);
    else {
      this._make();
      if (place) this.settle(...place);
    }
  }

  _make(known = null) {
    try {
      const node = new AudioWorkletNode(this.context, NAME, {
        numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', processorOptions: { settings: this._engine(), known },
      });
      node.parameters?.get('depth')?.setValueAtTime(this.values.depth, this.context.currentTime);
      this.inputNode.connect(node);
      this.keyNode.connect(node, 0, 1);
      node.connect(this.outputNode);
      this.workletNode = node;
    } catch (error) {
      console.error('Yer aç could not start, the sound passes unchanged:', error);
      this.inputNode.connect(this.outputNode);
    }
  }

  get port() { return this.workletNode?.port || null; }

  _post(message) { this.port?.postMessage(message); }

  // ---- settings

  /** What the processor is told, besides the depth, which the song can move. */
  _engine() { const { back, top, bottom, hit, align, flip } = this.values; return { back, top, bottom, hit, align, flip, level: this.level }; }

  updateParameter(name, value) {
    const before = this.values;
    this.values = clean({ ...before, [name]: value });
    if (name === 'depth' && !this.trying) this._depth(this.values.depth);
    if (name === 'own' && before.own && !this.values.own) this.returning = true;
    // Several settings arrive one after the other
    if (!this.turning) { this.turning = true; queueMicrotask(() => { this.turning = false; if (!this.gone) this._turn(); }); }
    return true;
  }

  setParametersState(settings) { for (const [name, value] of Object.entries(settings || {})) this.updateParameter(name, value); }

  getParametersState() { return this.values; }

  _depth(value) {
    const param = this.workletNode?.parameters?.get('depth'), now = this.context.currentTime;
    if (!param) return;
    param.cancelScheduledValues?.(now);
    param.setValueAtTime(value, now);
  }

  _turn() {
    const heardWith = JSON.stringify([this.values.flip, this.values.kicks]);
    if (this.returning) { this.returning = false; if (this.take) this._apply(this.take); }
    if (!this.trying) this._send();
    if (this.heardWith !== undefined && heardWith !== this.heardWith && this.song) this.hear(this.song);
    this.heardWith = heardWith;
  }

  _send() {
    const settings = this._engine(), text = JSON.stringify(settings);
    if (text === this.sent) return;
    this.sent = text;
    this._post({ settings });
  }

  // ---- listening

  /** The song has changed. Only the latest one counts. */
  hear(song) {
    this.song = song;
    if (this.gone) return Promise.resolve();
    if (this.busy) { this.again = true; return this.busy; }
    this.busy = (async () => {
      do {
        this.again = false;
        try { await this._listen(this.song); } catch (error) { if (!this.gone && !this.again) { console.warn('Yer aç could not listen to the song:', error); this._say({ state: 'failed' }); } }
      } while (this.again && !this.gone);
      this.busy = null;
    })();
    return this.busy;
  }

  /** Who plays here and who hits: everything that can be said before a note is rendered. Null when there is nothing to solve. */
  async _look(song) {
    const [trackId] = this.at, bass = sourceOf(song, trackId), candidates = await candidatesFor(song, trackId, workshop.run), there = new Set(candidates.map((c) => c.id));
    const chosen = this.values.kicks.filter((id) => there.has(id)), lost = candidates.length > 0 && this.values.kicks.length > 0 && !chosen.length, found = pickKicks(candidates), kicks = chosen.length ? chosen : found;
    // Said until somebody chooses again
    this.lost = lost || (this.lost && !this.values.kicks.length);
    const base = { candidates, kicks, lost: this.lost, bus: bass.tracks.size > 1, audio: bass.audio };
    const no = (state) => ({ ...base, state, found });
    if (trackId === 'master') return no('master');
    if (!bass.players.length && !bass.audio) return no(song.frozen?.(bass) ? 'frozen' : 'empty');
    if (!kicks.length) return no(await kickInside(bass.players, workshop.run) ? 'together' : candidates.some((c) => c.kit || (c.kick && c.mixed)) ? 'mixed' : bass.players.length === 1 && /808/.test(`${bass.players[0].name}${bass.players[0].url || ''}`) ? 'only808' : 'alone');
    return { ...base, bass, found };
  }

  async _listen(song) {
    const [trackId, effectId] = this.at, rate = this.context.sampleRate, seen = await this._look(song);
    if (this.gone || this.again) return;
    const { found, bass, ...told } = seen;
    this.onFound?.({ found, ...(told.lost && this.values.kicks.length > 0 && { kicks: [] }) });
    if (seen.state) { this.take = this.known = null; this._post({ known: null }); this._say({ ...told, take: null, compressor: song.compressor }); return; }
    const laid = passagesOf(song, bass, seen.kicks.map((id) => sourceOf(song, id))), tracks = byId(song.tracks);
    const level = downstream(tracks, trackId) / (downstream(tracks, seen.kicks[0]) / (tracks[seen.kicks[0]].gain ?? 1));
    // Known before anything is rendered: a fader that is moved is heard at once
    if (level !== this.level) { this.level = level; if (!this.trying) this._send(); }
    if (!this.take) this._say({ ...told, state: 'listening', compressor: song.compressor });
    const [low, ...hits] = await Promise.all([soundOf(song, trackId, effectId, laid, rate), ...seen.kicks.map((id) => soundOf(song, id, null, laid, rate))]);
    if (this.gone || this.again) return;
    const gains = seen.kicks.map((id) => tracks[id].gain ?? 1), sum = [low, hits, gains, level, this.values.flip], place = { laid, tracks: seen.kicks, song };
    const same = this.sum && this.sum[0] === low && JSON.stringify([gains, level, this.values.flip]) === JSON.stringify(this.sum.slice(2)) && hits.length === this.sum[1].length && hits.every((x, i) => x === this.sum[1][i]);
    if (!same || !this.take) {
      const factor = level * (this.values.flip ? -1 : 1), sounds = { bass: low.map((v) => v * factor), kick: low.map((_, i) => hits.reduce((t, x, k) => t + (x[i] || 0) * gains[k], 0)) };
      const take = await this.takeOf(sounds);
      if (this.gone || this.again) { this._forget(take.id); return; }
      this.sum = sum;
      this.parts = { hits, gains };
      this.take = take;
      this.hold(this.held, true);
      this._apply(take);
    }
    this._say({ ...told, state: 'ready', take: this.take, laid, compressor: song.compressor, place });
  }

  /** A bass and a kick, listened to: { id, rate, bass, kick, found, hits, both, low }. The worker keeps it until it is let go. */
  async takeOf({ bass, kick, found }, like = null) {
    const id = `${this.id} ${this.count = (this.count || 0) + 1}`, rate = this.context.sampleRate;
    this.takes.add(id);
    if (like) this.making.add(id); // no window knows of it yet
    return { id, rate, bass, kick, ...(await workshop.run('song', { id, rate, bass: like ? null : bass, kick, like: like?.id, found })) };
  }

  /** The takes a window still needs besides the one that is heard; all others are let go. */
  hold(ids = this.held, all = false) {
    this.held = ids;
    if (all) this.making.clear(); else ids.forEach((id) => this.making.delete(id));
    for (const id of this.takes) if (id !== this.take?.id && !ids.includes(id) && !this.making.has(id)) this._forget(id);
  }

  _forget(id) { this.takes.delete(id); if (workshop.running) workshop.run('forget', { id }).catch(() => {}); }

  /** The solver has answered: what is not in a person's hand follows it. */
  _apply({ found }) {
    const { settings } = found, values = Object.fromEntries([...FROM_SOLVER, ...(this.values.own ? [] : ['depth', 'back'])].map((name) => [name, settings[name]]));
    this.values = clean({ ...this.values, ...values });
    this.known = found.known;
    if (!this.trying) { this._post({ known: this.known }); this._depth(this.values.depth); this._send(); }
    this.onFound?.(values);
  }

  /** Another kick for as long as the pointer rests on it: { take, settings } or null. It is heard, but it is no setting. */
  attempt(other) {
    this.trying = other || null;
    const { depth, back, ...rest } = other ? { ...this.values, ...other.settings } : this.values;
    this._depth(depth);
    this.sent = null;
    this._post({ settings: { ...this._engine(), back, ...Object.fromEntries(FROM_SOLVER.map((name) => [name, rest[name]])) }, known: other ? other.take.found.known : this.known });
  }

  _say(news) {
    this.status = { ...this.status, ...news };
    this.views.forEach((view) => view(this.status));
  }

  /** For the window: what is known about the song so far. */
  watch(view) { this.views.add(view); view(this.status); return () => this.views.delete(view); }

  // ---- live

  /** Called when the insert knows its place. Without the stores of the studio (plugin lab, tests) it simply plays. */
  settle(trackId, effectId) {
    if (this.follower || isOffline(this.context)) return;
    this.at = [trackId, effectId];
    this.place = `${trackId} ${effectId}`;
    live.set(this.place, this);
    this.follower = import('./live.js').then(({ follow }) => { if (!this.gone) this.unlink = follow(this); }).catch((error) => console.warn('Yer aç cannot follow the song:', error));
  }

  // ---- render

  async prepare(song) {
    let known = null;
    if (song && this.at) {
      this.level = this._levelIn(song);
      if (this.values.align) try { known = await this._remembered(song); } catch (error) { console.warn('Yer aç renders without the hits it knows:', error); }
    }
    this._make(known);
  }

  _levelIn(song) {
    const tracks = Array.isArray(song.tracks) ? byId(song.tracks) : song.tracks || {}, kick = (this.values.kicks.length ? this.values.kicks : this.values.found)[0];
    return downstream(tracks, this.at[0]) / (downstream(tracks, kick) / (tracks[kick]?.gain ?? 1));
  }

  /** The hits of the studio's own Yer aç, at the rate of this render; if there is none, the song that is rendered is listened to. */
  async _remembered(song) {
    const { retune } = await import('./engine.js').then(({ engine }) => engine()), own = live.get(this.at.join(' ')), rate = this.context.sampleRate;
    if (own) {
      await own.busy;
      return own.known && retune(own.known, own.context.sampleRate, rate);
    }
    const lists = { ...song, instruments: Object.entries(song.instruments || {}).map(([id, i]) => ({ ...i, id })), tracks: Object.values(song.tracks || {}), openId: null };
    const kicks = this.values.kicks.length ? this.values.kicks : this.values.found, laid = passagesOf(lists, sourceOf(lists, this.at[0]), kicks.map((id) => sourceOf(lists, id))), tracks = byId(lists.tracks);
    const [low, ...hits] = await Promise.all([soundOf(lists, this.at[0], this.at[1], laid, rate), ...kicks.map((id) => soundOf(lists, id, null, laid, rate))]), factor = this.level * (this.values.flip ? -1 : 1);
    const { found } = await workshop.run('tried', { rate, bass: low.map((v) => v * factor), kick: low.map((_, i) => hits.reduce((t, x, k) => t + (x[i] || 0) * (tracks[kicks[k]].gain ?? 1), 0)) });
    return found.known;
  }

  reset() { this._post({ type: 'reset' }); }

  disconnect(destination) {
    if (destination) { super.disconnect(destination); return; }
    this.gone = true;
    if (live.get(this.place) === this) live.delete(this.place);
    this.unlink?.();
    this.views.clear();
    this._post({ type: 'remove' });
    this.keyNode.disconnect();
    this.workletNode?.disconnect();
    if (!isOffline(this.context)) {
      if (live.size) for (const id of this.takes) this._forget(id);
      else { workshop.stop(); emptyRenders(); }
    }
    this.take = this.sum = this.parts = this.song = null;
    super.disconnect();
  }
}

