/** Only picked notes need the score. The moving reverb also needs the transport position. */
import { WorkletEffect } from './WorkletEffect.js';
import { followInsert, isOffline, movingTempo, renderSong, songTiming } from './songTempo.js';
import { cleanOnly, turnsOf } from './delay/notes.js';

const renders = new WeakMap();
const PATIENCE = 2000;

/** Wait for the worklet, including when the first note is right at the start of the file. */
export async function readyForRender(context) {
  const waiting = renders.get(context) || [];
  renders.delete(context);
  await Promise.all(waiting.map((effect) => effect.prepare(renderSong(context))));
}

export class NoteEffect extends WorkletEffect {
  constructor(...args) {
    super(...args);
    const [context, , , , , settings, place] = args;
    this.values = { ...settings };
    this.at = place;
    if (isOffline(context)) renders.set(context, [...(renders.get(context) || []), this]);
    else if (place) this.settle(...place);
  }

  get choice() {
    const { engine, only } = this.values;
    return (engine?.value ?? engine) >= 0.5 ? cleanOnly(only?.value ?? only) : null;
  }

  get movingRoom() {
    const { engine } = this.values;
    return this.workletName === 'modern-reverb-processor' && (engine?.value ?? engine) >= 0.5;
  }

  updateParameter(name, value) {
    if (name === 'only' || name === 'engine') {
      this.values[name] = value;
      this._turn();
    }
    // A continuous ramp between room numbers would briefly select every room in between.
    const engine = this.values.engine;
    if (name === 'reverbAlgorithm' && (engine?.value ?? engine) >= 0.5) {
      const param = this.workletNode?.parameters?.get(name);
      if (param) {
        param.cancelScheduledValues(this.context.currentTime);
        param.setValueAtTime(value?.value ?? value, this.context.currentTime);
        return true;
      }
    }
    return name === 'only' ? true : super.updateParameter(name, value);
  }

  setParametersState(settings) {
    super.setParametersState(settings);
    Object.assign(this.values, settings);
    this._turn();
  }

  getParametersState() { return { ...super.getParametersState(), only: this.choice }; }

  settle(trackId, effectId) {
    this.at = [trackId, effectId];
    this._turn();
  }

  _turn() {
    if (this.turning || !this.at || this.gone || isOffline(this.context)) return;
    this.turning = true;
    queueMicrotask(async () => {
      try {
        if (!this.choice) {
          if (this.unlink) {
            this.port?.postMessage({ type: 'notes', turns: null });
            this.unlink();
            this.unlink = this.song = undefined;
          }
          if (!this.movingRoom) { this._leave(); return; }
        } else if (this.song) this.hear(this.song);
        else {
          const { follow } = await import('./transient/live.js');
          if (this.gone || !this.choice) return;
          this.unlink = follow(this, true);
        }
        if (!this.unfollow) {
          this.unfollow = followInsert(this, (clock) => {
            const tempo = movingTempo();
            this.port?.postMessage({ type: 'clock', clock, ...(this.map !== tempo && { tempo }) });
            this.map = tempo;
          });
        }
      } catch (error) { console.warn('Insert cannot follow the notes:', error); }
      finally { this.turning = false; }
    });
  }

  scoreFor(song) { return turnsOf(song, this.choice, this.at[0]); }

  hear(song) {
    this.song = song;
    this.port?.postMessage({ type: 'notes', turns: this.scoreFor(song) });
  }

  async prepare(song) {
    const { port, at, choice } = this;
    if (!at || !port) return;
    const turns = choice && song ? this.scoreFor(song) : null;
    if (!turns && !this.movingRoom) return;
    const { bpm, sync } = songTiming(this.context, at);
    if (bpm) port.postMessage({ type: 'clock', clock: { beats: sync.beats, time: sync.time, bpm, start: 0, end: null }, tempo: song?.tempo || null });
    await new Promise((resolve, reject) => {
      const finish = () => { clearTimeout(timer); port.removeEventListener('message', listen); };
      const listen = ({ data }) => { if (data.type === 'heard') { finish(); resolve(); } };
      const timer = setTimeout(() => { finish(); reject(new Error('Insert did not receive its notes')); }, PATIENCE);
      port.addEventListener('message', listen);
      port.start?.();
      port.postMessage({ type: 'notes', turns });
    });
  }

  _leave() {
    this.unlink?.();
    this.unfollow?.();
    this.unlink = this.unfollow = this.song = this.map = undefined;
  }

  disconnect(destination) {
    if (!destination) { this.gone = true; this._leave(); }
    super.disconnect(destination);
  }
}
