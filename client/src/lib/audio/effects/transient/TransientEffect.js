/**
 * Transient in a mixer insert, live and in a render.
 *
 * As long as every hit is treated alike this is a plain worklet effect: its settings are its parameters. When a sound of the
 * channel is set by itself, the processor has to know whose hit it hears. This object tells it the notes, where the song is, and
 * how loud every sound is over time where it arrives here (levels.js). A render gets the same before its first sample, so a file is what
 * was heard. Whatever is not known, a channel without notes, a keyboard that is played, a song that stands, follows the settings of the
 * whole channel.
 */
import { followInsert, isOffline, movingTempo, renderSong, songTiming } from '../songTempo.js';
import { WorkletEffect } from '../WorkletEffect.js';
import { listOf } from '../bugu/song.js';
import { cleanSounds, hasRecording, scoreOf, settingsFor, soundsIn } from './sounds.js';

const renders = new WeakMap(); // offline context -> effects that wait for their song
const PATIENCE = 2000; // ms for a processor to take its notes before a render begins

/** Before an offline context starts: every Transient in it knows its notes. */
export async function readyForRender(context) {
  const waiting = renders.get(context) || [];
  renders.delete(context);
  await Promise.all(waiting.map((effect) => effect.prepare(renderSong(context))));
}

const number = (value) => Number(value?.value ?? value);
/** Listening needs the studio around it, and that needs the effects: it is asked for when it is wanted */
const levelsOf = async (...song) => (await import('./levels.js')).levelsFor(...song);

export class TransientEffect extends WorkletEffect {
  constructor(...args) {
    super(...args);
    const [context, , , , , settings, place] = args;
    this.at = place; // [track, effect]
    this.values = { ...settings };
    this.song = null;
    if (isOffline(context)) renders.set(context, [...(renders.get(context) || []), this]);
    else if (place) this.settle(...place);
  }

  /** Sounds that are set by themselves, or null: an older project has none, whatever it says */
  get own() { return number(this.values.engine ?? 0) >= 0.5 ? cleanSounds(this.values.sounds) : null; }

  updateParameter(name, value) {
    this.values = { ...this.values, [name]: value?.value ?? value };
    if (name === 'sounds' || name === 'engine') this._turn();
    return name === 'sounds' ? true : super.updateParameter(name, value);
  }

  setParametersState(settings) {
    super.setParametersState(settings);
    this.values = { ...this.values, ...settings };
    if (this.follower) this._turn();
  }

  getParametersState() { return { ...super.getParametersState(), ...(this.values.sounds && { sounds: this.values.sounds }) }; }

  // ---- live

  /** Called when the insert knows its place. Without the stores of the studio (plugin lab, tests) it simply plays. */
  settle(trackId, effectId) {
    if (isOffline(this.context) || this.gone) return;
    this.at = [trackId, effectId];
    this._turn();
  }

  /** Several settings arrive one after the other. The song is only followed while a sound is set by itself. */
  _turn() {
    if (this.turning || !this.at || isOffline(this.context)) return;
    this.turning = true;
    queueMicrotask(() => {
      this.turning = false;
      if (this.gone) return;
      if (!this.own) { if (this.sent) this._tell([], []); return; }
      this.follower ||= import('./live.js').then(({ follow }) => {
        if (this.gone) return;
        this.unlink = follow(this);
        this.unfollow = followInsert(this, (clock) => this.port?.postMessage({ type: 'clock', clock, tempo: movingTempo() }));
      }).catch((error) => console.warn('Transient cannot follow the song, all hits are treated alike:', error));
      if (this.song) this._send();
    });
  }

  /** The song has changed. Only the latest one counts. */
  hear(song) { this.song = song; if (this.own) this._send(); }

  async _send() {
    const turn = this.sending = {}, { song } = this, sounds = soundsIn(song, this.at[0]), score = scoreOf(song, sounds);
    this.strangers = hasRecording(song, this.at[0]);
    // What is known is said at once; levels that still have to be read follow. Until then the last ones count
    this._tell(sounds, score, sounds.map(({ id }) => this.levels?.get(id) || null));
    try {
      const levels = await levelsOf(song, this.at, sounds);
      if (this.sending !== turn || this.gone || !this.own) return;
      this.levels = new Map(sounds.map(({ id }, i) => [id, levels[i]]));
      this._tell(sounds, score, levels);
    } catch (error) { console.warn('Transient could not listen to the sounds of this channel:', error); }
  }

  _tell(sounds, score, levels = []) {
    const own = settingsFor(this.own, sounds), list = Object.keys(own).length ? sounds.map(({ id, ends }, i) => ({ id, ends, levels: levels[i] || null, ...(own[id] || { follows: true }) })) : null, message = { type: 'sounds', sounds: list, score: list ? score : [], strangers: this.strangers };
    this.sent = Boolean(list);
    this.port?.postMessage(message);
  }

  // ---- render

  async prepare(song) {
    if (!this.own || !song || !this.at || !this.port) return;
    const whole = { ...song, instruments: listOf(song.instruments) }, sounds = soundsIn(whole, this.at[0]);
    if (!sounds.length) return;
    const levels = await levelsOf(whole, this.at, sounds).catch((error) => { console.warn('Transient could not listen to the sounds of this channel:', error); return []; });
    const { bpm, sync } = songTiming(this.context, this.at), { port } = this;
    if (bpm) port.postMessage({ type: 'clock', clock: { ...sync, later: undefined, bpm, start: 0, end: null }, tempo: song.tempo || null });
    let timer;
    const taken = new Promise((done) => { const listen = ({ data }) => { if (data.type === 'heard') { port.removeEventListener('message', listen); done(true); } }; port.addEventListener('message', listen); port.start?.(); timer = setTimeout(() => done(false), PATIENCE); });
    this.strangers = hasRecording(whole, this.at[0]);
    this._tell(sounds, scoreOf(whole, sounds), levels);
    if (!(await taken)) console.warn('Transient renders without its notes');
    clearTimeout(timer);
  }

  disconnect(destination) {
    if (!destination) { this.gone = true; this.unfollow?.(); this.unlink?.(); }
    super.disconnect(destination);
  }
}
