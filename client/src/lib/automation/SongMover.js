/**
 * Moves the controls of the studio along the automation clips of the song.
 *
 * The same object works live and in a render, so a file is what was heard. What Web Audio can schedule (a fader, the
 * numbers of an effect) is written a moment ahead on a fine grid. What is told to a running part (the dials of an
 * instrument, the bands of an equaliser) is told step by step; a render stops at every STEP for it.
 *
 * Nothing here touches the project: a control keeps the value it was set to and goes back to it when the song stops.
 */
import { readPatch, patchToEngine } from '@/lib/audio/synth/synthPatch';
import { macroSections, put } from '@/lib/audio/synth/macros';
import { rampParam } from '@/lib/audio/utils/paramRamp';
import { originalOf } from '@/lib/audio/effects/make-room/settings';
import { laneValueAt, valueOf } from './songAutomation';

export const STEP = 0.025; // seconds between two words to a running part, the pace of the live clock
const GRID = 0.01; // seconds between two written values
const BACK = 0.03; // seconds to go back to the value that was set

const linear = (db) => (db < -59.95 ? 0 : 10 ** (db / 20));
/** A patch with dials moved. Drums and bands are found by their own name, since their order can change. */
function moved(patch, values) {
  let next = patch;
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    const path = key.split('.');
    if (path[0] === 'pads') {
      const at = next.pads?.findIndex((pad) => String(pad.note) === path[1]) ?? -1;
      if (at < 0) continue;
      path[1] = at;
    }
    next = put(next, path, value);
  }
  return next;
}

const same = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9);

export class SongMover {
  /**
   * @param studio.insert(id) running mixer channel { gainNode, panNode, effects }
   * @param studio.instrument(id) running instrument
   * @param studio.channelSet(id) the channel as the project has it: { gain (linear), pan, sends, insertEffects }
   * @param studio.instrumentSet(id) the instrument as the project has it
   * @param studio.delay(target) seconds between the control and the ear
   */
  constructor(context, studio) {
    this.context = context;
    this.studio = studio;
    this.written = new Map(); // lane id -> { param, scale, base, value, time }
    this.told = new Map(); // receiver id -> { target, said: { key: value } }
    this.jumped = false;
  }

  /** The song goes on from somewhere else, or was edited: what was written ahead no longer counts. */
  jump() { this.jumped = true; }

  /** Seconds between two calls of `turn` that this plan needs; 0 when everything can be scheduled. */
  stepOf(plan) {
    return [...plan.values()].some(({ target }) => this._receiver(target)) ? STEP : 0;
  }

  // ---- what can be scheduled

  _effect({ channelId, effectId }) {
    const running = this.studio.insert(channelId)?.effects?.get(effectId);
    const set = this.studio.channelSet(channelId)?.insertEffects?.find((fx) => fx.id === effectId);
    return { node: running?.node, settings: set?.settings || running?.settings || {} };
  }

  /** The place in the sound a target moves, or null when it is told instead or is not there. */
  _place(target) {
    if (target.kind === 'channel') {
      const insert = this.studio.insert(target.channelId);
      const set = this.studio.channelSet(target.channelId);
      if (target.key === 'volume') return insert?.gainNode && { param: insert.fader || insert.gainNode.gain, scale: linear, base: set?.gain ?? 1 };
      if (target.key === 'pan') return insert?.panNode && { param: insert.panner || insert.panNode.pan, scale: Number, base: set?.pan ?? 0 };
      const bus = target.key.startsWith('send.') && target.key.slice(5);
      const param = bus && insert?.sends?.get(bus)?.gain?.gain;
      return param ? { param, scale: Number, base: set?.sends?.find((send) => send.busId === bus)?.level ?? 0 } : null;
    }
    if (target.kind !== 'effect') return null;
    const { node, settings } = this._effect(target);
    const param = (node?.workletNode || node)?.parameters?.get?.(target.key);
    const own = settings[target.key];
    return param ? { param, scale: Number, base: Number(own?.value ?? own ?? param.defaultValue) } : null;
  }

  /**
   * Write everything that can be scheduled up to `until`.
   * @param {Map} plan from `automationPlan`
   * @param {(time: number) => number} beatAt beat of the song that is heard at a time of the context
   */
  write(plan, beatAt, until) {
    const now = this.context.currentTime;
    for (const [id, lane] of plan) {
      const place = this._place(lane.target);
      if (!place) continue;
      const { param, scale, base } = place;
      const delay = this.studio.delay(lane.target);
      const valueAt = (time) => {
        const value = laneValueAt(lane, beatAt(time + delay));
        return value === undefined ? base : scale(value);
      };
      const steps = Boolean(lane.target.options || lane.target.step);
      let held = this.written.get(id);
      if (!held || held.param !== param || this.jumped || held.time < now) {
        held = { param, value: valueAt(now), time: now };
        param.cancelScheduledValues(now);
        param.setValueAtTime(held.value, now);
        this.written.set(id, held);
      } else {
        // Said again although nothing moved: a hand on the dial has wiped what was written
        param.setValueAtTime(held.value, held.time);
      }
      held.base = base;
      let moving = true; // there is an event at held.time
      while (held.time < until) {
        const time = held.time + GRID;
        // One grid early, so that a jump between two notes has happened when the second one starts
        const value = valueAt(time + GRID);
        if (same(value, held.value)) moving = false;
        else {
          if (steps) param.setValueAtTime(value, time);
          else {
            if (!moving) param.setValueAtTime(held.value, held.time);
            rampParam(param, value, time);
          }
          moving = true;
        }
        held.value = value;
        held.time = time;
      }
    }
    for (const [id, held] of this.written) if (!plan.has(id)) this._letGo(id, held, now);
    this.jumped = false;
  }

  _letGo(id, { param, base }, now) {
    this.written.delete(id);
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    rampParam(param, base, now + BACK);
  }

  // ---- what is told to a running part

  /** Who has to be told about a target: an instrument, the bands of an equaliser, or an effect that moves by itself (Buğu). */
  _receiver(target) {
    if (target.kind === 'instrument') return `instrument:${target.instrumentId}`;
    const list = target.kind === 'effect' && /^(bands|mine)\./.exec(target.key)?.[1];
    return list ? `${list}:${target.channelId}:${target.effectId}` : null;
  }

  /** Tell the running parts where their dials stand at this moment. */
  turn(plan, beatAt) {
    const now = this.context.currentTime;
    const wanted = new Map(); // before its first clip a dial is told its own value: undefined
    for (const { target, clips } of plan.values()) {
      const receiver = this._receiver(target);
      if (!receiver) continue;
      if (!wanted.has(receiver)) wanted.set(receiver, { target, values: {} });
      wanted.get(receiver).values[target.key] = laneValueAt({ target, clips }, beatAt(now + this.studio.delay(target)));
    }
    for (const [receiver, { target }] of this.told) if (!wanted.has(receiver)) wanted.set(receiver, { target, values: {} });
    for (const [receiver, { target, values }] of wanted) {
      const set = target.kind === 'instrument' ? this.studio.instrumentSet(target.instrumentId) : this._effect(target).settings;
      const before = this.told.get(receiver);
      const keys = [...new Set([...Object.keys(values), ...Object.keys(before?.values || {})])];
      if (!keys.length) continue;
      if (before?.set === set && before.part === this._part(target) && keys.every((key) => same(values[key], before.values[key]))) continue;
      this._tell(target, set, values, keys, plan);
      if (Object.keys(values).length) this.told.set(receiver, { target, set, values, part: this._part(target) });
      else this.told.delete(receiver);
    }
  }

  /**
   * An instrument that plays recordings as it stands when a render begins: its tone glides when it is told, and a render
   * has no moment before the first note for that. Synths read their dials with every note.
   */
  static beginning(set, plan, beat) {
    if (set.type !== 'sample') return set;
    const own = {};
    for (const lane of plan.values()) {
      if (lane.target.kind !== 'instrument' || lane.target.instrumentId !== originalOf(set.id)) continue;
      const value = laneValueAt(lane, beat);
      if (value !== undefined) own[lane.target.key] = value;
    }
    return Object.keys(own).length ? moved(set, own) : set;
  }

  _part(target) {
    return target.kind === 'instrument' ? this.studio.instrument(target.instrumentId) : this._effect(target).node;
  }

  _tell(target, set, values, keys, plan) {
    const part = this._part(target);
    if (!part || !set) return;
    if (target.kind === 'instrument') {
      const patch = moved(this._patch(set), values);
      const sections = new Set(keys.map((key) => key.split('.')[0]));
      if (sections.has('macros')) macroSections(patch.macros).forEach((section) => sections.add(section));
      part.updateParameters?.(patchToEngine(set.type, patch, [...sections]));
      return;
    }
    if (keys[0].startsWith('mine.')) {
      const own = Object.entries(values).filter(([, value]) => value !== undefined).map(([key, value]) => [key.slice(5), value]);
      // What else of this effect the song writes by itself
      const written = [...plan.values()].filter(({ target: other }) => other.kind === 'effect' && other.effectId === target.effectId && !this._receiver(other)).map(({ target: other }) => other.key);
      part.move?.(own.length ? Object.fromEntries(own) : null, ...(written.length ? [new Set(written)] : []));
      return;
    }
    // bands.<id>.<key>
    const bands = (set.bands || []).map((band) => {
      const own = Object.entries(values).map(([key, value]) => [key.split('.'), value]).filter(([path, value]) => value !== undefined && path[1] === String(band.id));
      return own.length ? { ...band, ...Object.fromEntries(own.map(([path, value]) => [path[2], value])) } : band;
    });
    part.port?.postMessage({ type: 'updateBands', bands });
  }

  _patch(set) {
    if (this.read?.set !== set) this.read = { set, patch: readPatch(set.type, set) };
    return this.read.patch;
  }

  /** The song stopped: every control goes back to where it was set. */
  stop() {
    const now = this.context.currentTime;
    this.written.forEach((held, id) => this._letGo(id, held, now));
    this.turn(new Map(), () => 0);
    this.jumped = false;
  }
}

/** The sends the song opens, as `channel>bus`: a render leaves out those that stand at zero. */
export const movedSends = (plan) => new Set([...plan.values()].filter(({ target }) => target.kind === 'channel' && target.key.startsWith('send.'))
  .map(({ target }) => `${target.channelId}>${target.key.slice(5)}`));

/** The settings of a mixer with every mix at the highest place it is taken to: how long a tail can get. */
export function atTheirMost(tracks, plan) {
  let next = tracks;
  for (const { target, clips } of plan.values()) {
    if (target.kind !== 'effect') continue;
    const track = next[target.channelId], effect = track?.insertEffects?.find((fx) => fx.id === target.effectId);
    if (!effect) continue;
    const echo = effect.settings?.engine >= 0.5 && /^modern-?delay$/i.test(effect.type);
    const room = effect.settings?.engine >= 0.5 && /^modern-?reverb$/i.test(effect.type);
    if (!['wet', 'mix'].includes(target.key) && !(room && target.key === 'decay') && !(echo && ['feedbackLeft', 'timeLeft', 'noteDivision'].includes(target.key))) continue;
    // Division numbers are not ordered by length. Allow a bar if the song turns that dial.
    const division = target.key === 'noteDivision';
    const level = ({ value }) => echo || room ? valueOf(target, value) : target.min + (target.max - target.min) * value;
    const most = division ? 5 : Math.max(...clips.flatMap((clip) => clip.points.map(level)));
    next = {
      ...next,
      [target.channelId]: {
        ...track,
        insertEffects: track.insertEffects.map((fx) => (fx.id === target.effectId
          ? { ...fx, settings: { ...fx.settings, [target.key]: division ? most : Math.max(most, Number(fx.settings?.[target.key]) || 0) } } : fx)),
      },
    };
  }
  return next;
}
