/**
 * Dalgakıran in a mixer insert, live and in a render.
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
import { meeting } from '../../keyTracks.js';
import { before } from '../bugu/raw.js';
import { candidatesFor, chosenIn, pickKicks } from './kicks.js';
import { emptyRenders, kicksOf, passagesOf, soundOf, sourceOf, together } from './material.js';
import { clean, keysIn } from './settings.js';

const NAME = 'make-room-processor';
export const workshop = openWorkshop('/worklets/make-room/make-room.worker.js');

const live = new Map(); // place in the mixer -> the running effect
const renders = new WeakMap(); // offline context -> effects that wait for their song
const FROM_SOLVER = ['top', 'bottom', 'hit', 'align'];

/** Before an offline context starts: every Dalgakıran in it knows its hits. */
export async function readyForRender(context) {
  const waiting = renders.get(context) || [];
  renders.delete(context);
  await Promise.all(waiting.map((effect) => effect.prepare(renderSong(context))));
}

export class MakeRoomEffect extends BaseEffect {
  constructor(context, settings = null, place = null) {
    super(context, 'make-room', 'MakeRoom');
    this.values = clean(settings);
    this.keyNode = context.createGain(); // the kicks arrive here, see MixerInsert.setKeys
    this.ownNode = context.createGain(); // and here those that play on the same channel as the bass
    this.at = place; // [track, effect]
    this.level = 1;
    this.apart = 0; // 1: it hears the kick in front of its channel's effects
    this.known = null;
    this.views = new Set();
    this.takes = new Set(); // names of what the worker keeps for it
    this.held = [];
    this.making = new Set();
    this.status = { state: 'listening', kicks: [], candidates: [], suits: [] }; // everything a window can tell, see `watch`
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
        numberOfInputs: 3, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', processorOptions: { settings: this._engine(), known },
      });
      node.parameters?.get('depth')?.setValueAtTime(this.values.depth, this.context.currentTime);
      this.inputNode.connect(node);
      this.keyNode.connect(node, 0, 1);
      this.ownNode.connect(node, 0, 2);
      node.connect(this.outputNode);
      this.workletNode = node;
    } catch (error) {
      console.error('Dalgakıran could not start, the sound passes unchanged:', error);
      this.inputNode.connect(this.outputNode);
    }
  }

  get port() { return this.workletNode?.port || null; }

  _post(message) { this.port?.postMessage(message); }

  // ---- settings

  /** What the processor is told, besides the depth, which the song can move. */
  _engine() { const { back, top, bottom, hit, align, flip } = this.values; return { back, top, bottom, hit, align, flip, level: this.level, apart: this.apart }; }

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
        try { await this._listen(this.song); } catch (error) { if (!this.gone && !this.again) { console.warn('Dalgakıran could not listen to the song:', error); this.say({ state: 'failed' }); } }
      } while (this.again && !this.gone);
      this.busy = null;
    })();
    return this.busy;
  }

  /** Who plays here and who hits: everything that can be said before a note is rendered. Null when there is nothing to solve. */
  async _look(song) {
    const [trackId, effectId] = this.at, { candidates, blocked, below, drum, basses } = await candidatesFor(song, this.at, workshop.run);
    const chosen = chosenIn(song, candidates, this.values.kicks), lost = candidates.length > 0 && this.values.kicks.length > 0 && !chosen.length, found = pickKicks(candidates), kicks = chosen.length ? chosen : found;
    const own = kicks.filter((id) => candidates.find((c) => c.id === id)?.own), bass = sourceOf(song, trackId, own);
    // Said until somebody chooses again
    this.lost = lost || (this.lost && !this.values.kicks.length);
    const base = { candidates, kicks, chosen: chosen.length > 0, lost: this.lost, bus: bass.tracks.size > 1, audio: bass.audio, blocked, below, basses, inFront: before(song.tracks.find((t) => t.id === trackId), effectId).length };
    const no = (state) => ({ ...base, state, found });
    if (trackId === 'master') return no('master');
    if (drum) return { ...no(drum === 'kick' ? 'onkick' : 'ondrum'), found: [], idle: true }; // it was put on the wrong channel
    if (!bass.players.length && !bass.audio) return no(song.frozen?.(bass) ? 'frozen' : 'empty');
    if (!kicks.length) return no(blocked || below ? 'together' : candidates.some((c) => c.audio || c.kit || c.group) ? 'mixed' : bass.players.length === 1 && /808/.test(`${bass.players[0].name}${bass.players[0].url || ''}`) ? 'only808' : 'alone');
    return { ...base, bass, own, found };
  }

  async _listen(song) {
    const [trackId, effectId] = this.at, rate = this.context.sampleRate, seen = await this._look(song);
    if (this.gone || this.again) return;
    const { found, bass, own, idle, ...told } = seen;
    // Nothing of an earlier answer may be left, in a file neither
    if (idle) this.onFound?.({ found: [], kicks: [], own: false, depth: 0, align: 0 });
    else this.onFound?.({ found, ...(this.values.kicks.length > 0 && { kicks: told.chosen ? told.kicks : told.lost ? [] : this.values.kicks }) });
    if (seen.state) { this.take = this.known = null; this._post({ known: null }); this.say({ ...told, take: null, laid: null, place: null, compressor: song.compressor }); return; }
    const laid = passagesOf(song, bass, seen.kicks.map((id) => sourceOf(song, id))), meet = meeting(song.tracks, trackId, seen.kicks), { level } = meet;
    // Known before anything is rendered: a fader that is moved is heard at once
    if (level !== this.level) { this.level = level; if (!this.trying) this._send(); }
    if (!this.take) this.say({ ...told, state: 'listening', compressor: song.compressor });
    const [low, parts] = await Promise.all([soundOf(song, trackId, effectId, laid, rate, { without: own }), kicksOf(song, this.at, meet, laid, rate)]);
    if (this.gone || this.again) return;
    const hits = parts.flatMap(({ x, ear }) => [x, ear]), gains = parts.map(({ gain }) => gain), sum = [low, hits, gains, level, this.values.flip], place = { laid, kicks: seen.kicks, meet, song };
    const same = this.sum && this.sum[0] === low && JSON.stringify([gains, level, this.values.flip]) === JSON.stringify(this.sum.slice(2)) && hits.length === this.sum[1].length && hits.every((x, i) => x === this.sum[1][i]);
    if (!same || !this.take) {
      const factor = level * (this.values.flip ? -1 : 1), sounds = { bass: low.map((v) => v * factor), ...together(parts, low.length) };
      const take = await this.takeOf(sounds);
      if (this.gone || this.again) { this._forget(take.id); return; }
      this.sum = sum;
      this.parts = parts;
      this.apart = Number(Boolean(sounds.ear));
      this.take = take;
      this.hold(this.held, true);
      this._apply(take);
    }
    this.say({ ...told, state: 'ready', take: this.take, laid, compressor: song.compressor, place });
  }

  /** A bass and a kick, listened to: { id, rate, bass, kick, ear, found, hits, both, low }. The worker keeps it until it is let go. */
  async takeOf({ bass, kick, ear = null, found }, like = null) {
    const id = `${this.id} ${this.count = (this.count || 0) + 1}`, rate = this.context.sampleRate;
    this.takes.add(id);
    if (like) this.making.add(id); // no window knows of it yet
    return { id, rate, bass, kick, ear, ...(await workshop.run('song', { id, rate, bass: like ? null : bass, kick, ear, like: like?.id, found })) };
  }

  /** The takes a window still needs besides the one that is heard and those that are proposed; all others are let go. */
  hold(ids = this.held, all = false) {
    this.held = ids;
    if (all) this.making.clear(); else ids.forEach((id) => this.making.delete(id));
    const { shorter, suits = [] } = this.status, offered = [shorter, ...suits].map((one) => one?.take.id);
    for (const id of this.takes) if (id !== this.take?.id && !ids.includes(id) && !offered.includes(id) && !this.making.has(id)) this._forget(id);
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

  say(news) {
    this.status = { ...this.status, ...news };
    this.views.forEach((view) => view(this.status));
  }

  /**
   * For the window: what is known about the song so far.
   * state: listening | ready | master | empty | frozen | together | mixed | only808 | alone | failed |
   *   onkick | ondrum (it sits on a drum, `basses` tells where the bass is)
   * candidates: every kick it could listen to (kicks.js), kicks: the ids it listens to, chosen: a person said so, lost: they are gone
   * blocked, below, inFront: a kick plays here but cannot be taken apart, see `candidatesFor`; effects in front of this one
   * bus: channels play into this one, audio: recordings sound here, compressor: another one is pushed down { id, source }
   * take: { bass, kick, ear, found, hits, both, … } the sounds and the solver's answer, laid, place: where they come from
   * shorter, suits, seeking: what it can propose (advice.js), only while a window is open
   */
  watch(view) { this.views.add(view); view(this.status); return () => this.views.delete(view); }

  // ---- live

  /** Called when the insert knows its place. Without the stores of the studio (plugin lab, tests) it simply plays. */
  settle(trackId, effectId) {
    if (this.follower || isOffline(this.context)) return;
    this.at = [trackId, effectId];
    this.place = `${trackId} ${effectId}`;
    live.set(this.place, this);
    this.follower = import('./live.js').then(({ follow }) => { if (!this.gone) this.unlink = follow(this); }).catch((error) => console.warn('Dalgakıran cannot follow the song:', error));
  }

  // ---- render

  async prepare(song) {
    let known = null;
    if (song && this.at) {
      const meet = meeting(song.tracks, this.at[0], keysIn(this.values));
      this.level = meet.level;
      this.apart = Number(meet.apart);
      if (this.values.align) try { known = await this._remembered(song); } catch (error) { console.warn('Dalgakıran renders without the hits it knows:', error); }
    }
    this._make(known);
  }

  /** The hits of the studio's own Dalgakıran, at the rate of this render; if there is none, the song that is rendered is listened to. */
  async _remembered(song) {
    const { retune } = await import('./engine.js').then(({ engine }) => engine()), own = live.get(this.at.join(' ')), rate = this.context.sampleRate;
    if (own) {
      await own.busy;
      return own.known && retune(own.known, own.context.sampleRate, rate);
    }
    const lists = { ...song, instruments: Object.entries(song.instruments || {}).map(([id, i]) => ({ ...i, id })), tracks: Object.values(song.tracks || {}), openId: null };
    const kicks = keysIn(this.values), meet = meeting(lists.tracks, this.at[0], kicks), without = meet.kicks.filter((kick) => kick.own).map((kick) => kick.id), laid = passagesOf(lists, sourceOf(lists, this.at[0], without), kicks.map((id) => sourceOf(lists, id)));
    const [low, parts] = await Promise.all([soundOf(lists, this.at[0], this.at[1], laid, rate, { without }), kicksOf(lists, this.at, meet, laid, rate)]), factor = this.level * (this.values.flip ? -1 : 1);
    const { found } = await workshop.run('tried', { rate, bass: low.map((v) => v * factor), ...together(parts, low.length) });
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
    this.ownNode.disconnect();
    this.workletNode?.disconnect();
    if (!isOffline(this.context)) {
      if (live.size) for (const id of this.takes) this._forget(id);
      else { workshop.stop(); emptyRenders(); }
    }
    this.take = this.sum = this.parts = this.song = null;
    super.disconnect();
  }
}

