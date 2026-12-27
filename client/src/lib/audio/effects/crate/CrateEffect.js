/**
 * Crate in a mixer insert, live and in a render: the vinyl processor with the settings of the project.
 *
 * On top of that it can be moved without touching the project: by the song (age and parts, see SongMover) and by somebody
 * who only wants to hear another record (`attempt`). Both end with the settings as they are.
 */
import { WorkletEffect } from '../WorkletEffect.js';
import { RAW, resolve } from './discs.js';

const STEP = 0.025; // seconds between two words of the song, see SongMover

export class CrateEffect extends WorkletEffect {
  constructor(...args) {
    super(...args);
    this.values = { ...args[5] }; // the settings of the project
    this.trying = null; // settings that are only listened to
    this.dials = null; // where the song has the age and the parts
    this.taken = null; // settings the song writes itself
    this.sent = {};
  }

  _write(raw, glide = 0) {
    const params = this.workletNode?.parameters, now = this.context.currentTime;
    if (!params) return;
    for (const key of RAW) {
      const param = params.get(key), value = Number(raw[key]?.value ?? raw[key] ?? param?.defaultValue);
      if (!param || !Number.isFinite(value) || this.taken?.has(key) || this.sent[key] === value) continue;
      const from = this.sent[key];
      param.cancelScheduledValues?.(now);
      if (glide && from !== undefined && key !== 'rpm') { param.setValueAtTime(from, now); param.linearRampToValueAtTime(value, now + glide); } else param.setValueAtTime(value, now);
      this.sent[key] = value;
    }
  }

  _heard() { const settings = this.trying || this.values; return this.dials ? resolve(settings, this.dials).raw : settings; }

  updateParameter(name, value) {
    this.values = { ...this.values, [name]: value && typeof value === 'object' && 'value' in value ? value.value : value };
    // Several settings arrive one after the other
    if (!this.turning) { this.turning = true; queueMicrotask(() => { this.turning = false; if (!this.gone) this._write(this._heard()); }); }
    return true;
  }

  setParametersState(settings) {
    this.values = { ...this.values, ...settings };
    this._write(this._heard());
  }

  getParametersState() { return this.values || {}; }

  /** Other settings for as long as somebody listens to them; null goes back. They are heard, but they are no settings. */
  attempt(settings) {
    if ((settings || null) === this.trying) return;
    this.trying = settings || null;
    this._write(this._heard());
  }

  /** The song turns { age, tone, drift, dust }, or null once it has stopped. `taken`: settings it writes by itself. */
  move(dials, taken = null) {
    const let_go = this.taken;
    this.dials = dials;
    this.taken = taken?.size ? taken : null;
    if (let_go) for (const key of let_go) if (!this.taken?.has(key)) delete this.sent[key];
    this._write(this._heard(), dials ? STEP : 0);
  }

  disconnect(destination) {
    if (!destination) this.gone = true;
    super.disconnect(destination);
  }
}
