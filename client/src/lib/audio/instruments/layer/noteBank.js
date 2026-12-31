/**
 * The tone of Nova notes, recorded once and played as often as needed. The oscillators of a voice are some forty audio
 * nodes, a recording is one. What is recorded is everything up to the filter: oscillators, FM, drive, and what moves
 * them. The filter, its envelope, the loudness and the effects stay live, so dials, velocity, pressure and letting go
 * work on a recorded note as on any other.
 *
 * Recordings are made in the background, while the song may be playing. They live as long as an
 * instrument uses them and are never saved.
 */
import { LFO, tempo } from '../../synth/LFO.js';
import { noteLevels, usable } from '../../synth/modulation/VoiceModulation.js';

import { isRecorded } from '../../synth/recordedOsc.js';
import { ZenithSynth } from '../../synth/ZenithSynth.js';

/** The strength notes are recorded with when nobody says how hard they are played. */
export const PLAYED = 90;

const APART = 3; // semitones from one recorded key to the next, so no note is moved further than one
const AROUND = 12; // recorded without being asked, to both sides of home
const TOUCH = 12; // velocities that share a recording, where the tone depends on it: at most half a dB of an overtone
const KEEP_MS = 30000; // undo, or closing and opening a window, finds the recordings again

/*
 * A recording repeats after some seconds, and every oscillator then has to go round a whole number of times. The longer
 * it is, the less they are bent for that: at most 1.7 cents, about what chance does to the oscillators of a live voice.
 */
const LOOP = 4; // seconds
const LONG_LOOP = 8; // for low notes
const BENT = 510; // Hz × seconds that keep within those cents
const LONGEST = 10; // where slow movement needs it
const LOWEST = 35; // below it even that is too much
const SEAM = 0.3;
const SLOW_SEAM = 1; // slow movement does not repeat, so the end slides into the beginning
const NOISE = 2; // seconds after which the noise repeats

/*
 * How much all recordings may take. Beyond it the one that has not been played for the longest time goes, if that is
 * more than a minute; if all are in use, new notes simply stay live. Nothing is lost but processor time.
 */
export const room = { bytes: ((globalThis.navigator?.deviceMemory || 8) <= 4 ? 96 : 256) * 2 ** 20 };
const IN_USE_MS = 60000;

const hz = (note) => 440 * 2 ** ((note - 69) / 12);
const midi = (frequency) => 69 + 12 * Math.log2(frequency / 440);
const zoneOf = (note) => Math.round(note / APART) * APART;
const now = () => performance.now();

const PLAYED_BY_HAND = ['mod_wheel', 'aftertouch'];
const inTone = ({ destination }) => /^(osc\.|lfo\.|filter\.drive)/.test(destination);
/** At rest: it may be turned up, but adds nothing now. */
const resting = ({ source, amount }) => !amount || PLAYED_BY_HAND.includes(source);

/** The routes that move what is in a recording, and the ones that move the live filter behind it. */
export const toneRoutes = (slots) => usable(slots).filter(inTone);
export const filterRoutes = (slots) => usable(slots).filter((slot) => !inTone(slot));

const movedBy = (preset, pattern) => toneRoutes(preset.modulation).filter((slot) => !resting(slot) && pattern.test(slot.source));

/** The LFOs that move the tone, as they run at this tempo. `cents`: they move its pitch. */
function lfosOf(preset) {
  const routes = movedBy(preset, /^lfo_/);
  return [...new Set(routes.map(({ source }) => source))].filter((source) => preset.lfos?.[source.slice(4) - 1]).map((source) => {
    const index = source.slice(4) - 1;
    const lfo = new LFO(null);
    lfo.setSettings(preset.lfos[index]);
    const cents = routes.some((slot) => slot.source === source && slot.destination.endsWith('.detune'));
    return { index, frequency: lfo.frequency, synced: lfo.tempoSync, slow: !lfo.tempoSync && lfo.frequency < 2, cents };
  });
}

/** FM drives single oscillators only, and rings out faster for a soft note. */
function fmOf({ fm, oscillators }) {
  const osc = oscillators[fm?.targetOsc ?? 0];
  const single = osc?.enabled && !(osc.unisonVoices > 1) && !/noise|^supersaw$/.test(osc.waveform);
  return fm?.enabled && fm.depth > 0.001 && single ? fm : null;
}

/** Everything a recording depends on, as text. Dials that are not in it can be turned while recordings play. */
export function toneOf(preset) {
  const { voicing, oscillators, filter, lfos = [], modulation } = preset;
  const used = lfosOf(preset);
  return JSON.stringify([
    voicing, filter.drive, fmOf(preset), oscillators.map((osc) => osc.enabled && osc),
    toneRoutes(modulation).map((slot) => (resting(slot) ? slot.destination : slot)),
    used.map(({ index }) => lfos[index]), used.some(({ synced }) => synced) && tempo.bpm,
  ]);
}

/**
 * A mono sound is cheap and its notes glide into each other. An envelope that shapes the tone also lets go of it, and
 * that is not in a recording; a slow drift of the pitch would jump where the recording repeats. Those stay live, and
 * so does a slot that plays a recording already.
 */
export const canRecord = (preset) => preset.voiceMode !== 'mono' && !preset.oscillators.some((osc) => osc.enabled && isRecorded(osc)) && !movedBy(preset, /^env_/).length
  && !toneRoutes(preset.modulation).some((slot) => !resting(slot) && slot.destination.startsWith('lfo.'))
  && !lfosOf(preset).some(({ slow, cents }) => slow && cents);

/** Oscillators of one note. A handful of them costs no more than the rest of the voice. */
export const oscillatorsOf = ({ oscillators }) => oscillators.reduce((sum, { enabled, waveformB, morph, unisonVoices = 1 }) => (
  sum + (enabled ? unisonVoices * (waveformB && morph ? 2 : 1) : 0)), 0);

/** The seconds a recording has before it repeats, how long that part is, and how far its end slides into its beginning. */
function loopOf(preset, note) {
  const lfos = lfosOf(preset);
  const slow = lfos.filter((lfo) => lfo.slow);
  const spread = preset.oscillators.filter((osc) => osc.enabled && osc.unisonVoices > 1);
  const lowest = hz(note) * 2 ** Math.min(0, ...spread.map((osc) => osc.octave || 0));
  const least = Math.min(LONG_LOOP, Math.max(LOOP, BENT / lowest));
  const synced = lfos.filter((lfo) => lfo.synced).map((lfo) => 1 / lfo.frequency);
  const unit = Math.max(...synced, synced.length ? 0 : NOISE);
  const lengths = [];
  for (let n = Math.max(1, Math.ceil(least / unit - 0.01)); !lengths.length || (slow.length && n * unit <= LONGEST); n++) lengths.push(n * unit);
  const jump = (seconds) => slow.reduce((sum, { frequency }) => sum + Math.abs(seconds * frequency - Math.round(seconds * frequency)), 0);
  const seconds = lengths.reduce((best, length) => (jump(length) < jump(best) - 0.02 ? length : best));
  const seam = slow.length ? SLOW_SEAM : SEAM;
  return { seconds, seam, from: Math.max(seam, (fmOf(preset)?.decay || 0) + 0.05) };
}

/** A voice that ends in front of its filter, tuned in the middle of what chance does to a live one. */
class Take extends ZenithSynth {
  play(note, velocity, { seconds }) {
    const { context, modSlots } = this;
    const routed = new Set(usable(modSlots).map((slot) => slot.destination));
    this.currentBaseFrequency = hz(note);
    this._drift = 0;
    for (const lfo of this._lfos || []) {
      if (lfo.frequency >= 2) lfo.frequency = Math.round(lfo.frequency * seconds) / seconds;
    }
    this._makeTone(0, { startFrequency: hz(note), baseFrequency: hz(note), velocity, routed, random: () => 0.5 });
    this._driveInto(context.destination, routed);
    this.modSlots = toneRoutes(modSlots);
    this._startRoutes(0, { velocity, levels: noteLevels(velocity), routed });

    // Every oscillator goes round a whole number of times in the loop
    const close = (osc, cents) => {
      const ratio = 2 ** (cents / 1200);
      osc.frequency.setValueAtTime(Math.max(1, Math.round(osc.frequency.value * ratio * seconds)) / seconds / ratio, 0);
    };
    this.oscillators.forEach((slot, i) => {
      const cents = slot?.cents || [this.oscillatorSettings[i].detune || 0];
      (slot?.oscillators || [slot]).forEach((osc, k) => osc?.frequency && close(osc, cents[k])); // noise has none
    });
    if (this.fmOsc) close(this.fmOsc, 0);
  }
}

/*
 * Played a little faster or slower, a recording loses treble where the browser draws straight lines between its samples:
 * 1.2 dB at 10 kHz, 3 at 16. A recording is made that much brighter, once it is known what this browser does.
 */
const BRIGHTER = 0.1;
let straight = null;
const drawsLines = (rate) => (straight ||= (async () => {
  const context = new OfflineAudioContext(1, 4000, rate);
  const source = context.createBufferSource();
  source.buffer = context.createBuffer(1, 5000, rate);
  source.buffer.getChannelData(0).forEach((_, i, x) => { x[i] = Math.sin(0.6 * Math.PI * i); });
  source.playbackRate.value = 1.01;
  source.connect(context.destination);
  source.start();
  const heard = (await context.startRendering()).getChannelData(0);
  return heard.reduce((sum, x) => sum + x * x, 0) / 2000 < 0.8;
})());

function brighten(x) {
  let before = x[0];
  for (let i = 0; i < x.length - 1; i++) {
    const here = x[i];
    x[i] = here + BRIGHTER * (2 * here - before - x[i + 1]);
    before = here;
  }
}

async function record(preset, zone, velocity, rate) {
  const loop = loopOf(preset, zone);
  const [from, length, seam] = [loop.from, loop.seconds, loop.seam].map((x) => Math.round(x * rate));
  const seconds = length / rate;
  // The key moves by a few cents so that it goes round exactly, which its playback takes back; four, for oscillators
  // two octaves below
  const note = midi(Math.max(1, Math.round((hz(zone) * seconds) / 4)) * 4 / seconds);
  const context = new OfflineAudioContext(2, from + length, rate);
  const take = new Take(context);
  take.loadPreset({ ...preset, voiceMode: 'poly', portamento: 0 });
  take.play(note, velocity, { seconds });
  const [buffer, lines] = await Promise.all([context.startRendering(), drawsLines(rate)]);
  for (let c = 0; c < 2; c++) {
    const x = buffer.getChannelData(c);
    if (lines) brighten(x);
    for (let i = 0; i < seam; i++) {
      const at = from + length - seam + i;
      const mix = (i + 1) / seam;
      x[at] = x[at] * (1 - mix) + x[at - length] * mix;
    }
  }
  return { buffer, note, loopStart: from / rate, loopEnd: (from + length) / rate };
}

const banks = new Map();
const sizeOf = ({ buffer }) => buffer.length * buffer.numberOfChannels * 4;
/** How much the recordings take, in bytes. */
export const recordedBytes = () => [...banks.values()].reduce((sum, bank) => sum + bank.bytes, 0);

/** Space for one more, if need be from what has not been played for a while. */
function makeRoom({ preset, zone, rate }) {
  const { from, seconds } = loopOf(preset, zone);
  while (recordedBytes() + (from + seconds) * rate * 8 > room.bytes) {
    const all = [...banks.values()].flatMap((bank) => [...bank.takes].filter(([, take]) => take.recording).map(([key, take]) => ({ bank, key, used: bank.users ? take.used : -Infinity })));
    const oldest = all.reduce((a, b) => (b.used < a.used ? b : a), { used: Infinity });
    if (oldest.used > now() - IN_USE_MS) return false;
    oldest.bank.takes.delete(oldest.key);
  }
  return true;
}

/* What is about to be played goes first. A few at a time, on a machine that has cores to spare beside the music */
const waiting = [];
const AT_ONCE = Math.max(1, Math.min(4, Math.floor((globalThis.navigator?.hardwareConcurrency || 4) / 4)));
let working = 0;
async function work() {
  if (working >= AT_ONCE) return;
  working++;
  while (waiting.length) {
    const task = waiting.shift();
    try {
      task.done(makeRoom(task) ? await record(task.preset, task.zone, task.velocity, task.rate) : null);
    } catch (error) {
      console.warn('A note could not be recorded:', error);
      task.done(null, true);
    }
    await new Promise((next) => { setTimeout(next); }); // the studio gets to breathe
  }
  working--;
}

class NoteBank {
  constructor(key, preset, rate) {
    Object.assign(this, { key, preset, rate, users: 0, takes: new Map() });
    this.touched = Boolean(fmOf(preset) || movedBy(preset, /^velocity$/).length);
  }

  _strength(velocity) {
    return this.touched ? Math.max(1, Math.min(127, PLAYED + TOUCH * Math.round((velocity - PLAYED) / TOUCH))) : PLAYED;
  }

  /** The recording for a note, or null while there is none; asking for it moves it to the front. */
  find(note, velocity = PLAYED) {
    if (note < LOWEST) return null;
    const take = this.takes.get(`${zoneOf(note)} ${this._strength(velocity)}`);
    if (!take?.recording) this.want(note, velocity, true);
    else take.used = now();
    return take?.recording || null;
  }

  /** Records a note, if that has not been done or asked for. */
  want(note, velocity = PLAYED, soon = false) {
    if (note < LOWEST) return null;
    const [zone, strength] = [zoneOf(note), this._strength(velocity)];
    const key = `${zone} ${strength}`;
    let take = this.takes.get(key);
    if (!take) {
      take = { recording: null, used: now() };
      take.ready = new Promise((resolve) => {
        const done = (recording, broken) => {
          Object.assign(take, { recording, task: null });
          if (!recording && !broken) this.takes.delete(key); // no room, or not wanted any more: it may be asked for again
          resolve(recording);
        };
        take.task = { preset: this.preset, rate: this.rate, zone, velocity: strength, done };
      });
      this.takes.set(key, take);
      waiting.push(take.task);
      work();
    }
    const at = waiting.indexOf(take.task);
    if (soon && at > 0) waiting.unshift(...waiting.splice(at, 1));
    return take.ready;
  }

  /** Recorded for these notes, first of all: keys, or [key, velocity]. */
  prepare(notes) {
    return Promise.all(notes.map((note) => [note].flat()).reverse().map(([note, velocity]) => this.want(note, velocity, true)));
  }

  /** And then outward from home. */
  prepareAround(home) {
    const zones = [];
    for (let away = 0; away <= AROUND; away += APART) zones.push(home - away, home + away);
    return Promise.all(zones.map((zone) => this.want(zone)));
  }

  release() {
    this.users--;
    if (this.users) return;
    for (const { task } of this.takes.values()) {
      const at = waiting.indexOf(task);
      if (at < 0) continue;
      waiting.splice(at, 1);
      task.done(null);
    }
    clearTimeout(this.leaving);
    this.leaving = setTimeout(() => !this.users && banks.delete(this.key), KEEP_MS);
  }

  get bytes() {
    return [...this.takes.values()].reduce((sum, { recording }) => sum + (recording ? sizeOf(recording) : 0), 0);
  }
}

/** The recordings of a sound, shared by everything that plays it. Give them back with release(). */
export function openBank(preset, rate) {
  const key = `${rate} ${toneOf(preset)}`;
  if (!banks.has(key)) banks.set(key, new NoteBank(key, structuredClone(preset), rate));
  const bank = banks.get(key);
  bank.users++;
  return bank;
}
