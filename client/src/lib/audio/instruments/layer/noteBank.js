/**
 * Notes of a Nova sound, recorded once and played as often as needed. A voice is some forty audio nodes, a recording
 * is one. Everything up to the loudness of the note is in the recording; its envelope and the effects stay live.
 *
 * Recordings are made in the background, while the song may be playing. They live as long as an
 * instrument uses them and are never saved.
 */
import { LFO, tempo } from '../../synth/LFO.js';
import { usable } from '../../synth/modulation/VoiceModulation.js';
import { ZenithSynth } from '../../synth/ZenithSynth.js';

/** The strength every recording is played with. Harder or softer notes change their level, not their colour. */
export const PLAYED = 90;

const APART = 3; // semitones from one recorded key to the next, so no note is moved further than one
const AROUND = 12; // recorded without being asked, to both sides of home
const KEEP_MS = 30000; // undo, or closing and opening a window, finds the recordings again

const LOOP = 2; // seconds
const MOVING_LOOP = 4;
const LONGEST_LOOP = 8;
const SEAM = 0.3;

const hz = (note) => 440 * 2 ** ((note - 69) / 12);
const midi = (frequency) => 69 + 12 * Math.log2(frequency / 440);
const zoneOf = (note) => Math.round(note / APART) * APART;

/** The LFOs a sound is moved by, with the frequency they have at this tempo. */
function lfosOf({ modulation, lfos = [] }) {
  const used = new Set(usable(modulation).map(({ source }) => /^lfo_(\d)$/.exec(source)?.[1]).filter(Boolean));
  return [...used].filter((n) => lfos[n - 1]).map((n) => {
    const lfo = new LFO(null);
    lfo.setSettings(lfos[n - 1]);
    return lfo;
  });
}

/** A mono sound is cheap and its notes hang together; pressure moves a note that has already begun. Those stay live. */
export const canRecord = (preset) => preset.voiceMode !== 'mono' && !usable(preset.modulation).some(({ source }) => source === 'aftertouch');

/** Where the loop begins, once the filter has come to rest, and how long it is. A synced LFO goes round in it exactly. */
function loopOf(preset) {
  const { filterEnvelope: env, fm } = preset;
  const lfos = lfosOf(preset);
  let seconds = lfos.length ? MOVING_LOOP : LOOP;
  const synced = lfos.filter((lfo) => lfo.tempoSync).map((lfo) => 1 / lfo.frequency);
  if (synced.length) {
    seconds = Math.max(...synced);
    while (seconds > LONGEST_LOOP) seconds /= 2;
    while (seconds < LOOP) seconds *= 2;
  }
  return { seconds, from: Math.max(env.delay + env.attack + env.hold + env.decay, fm?.enabled ? fm.decay : 0) + SEAM };
}

async function record(preset, note, rate) {
  const loop = loopOf(preset);
  const [from, length] = [loop.from, loop.seconds].map((x) => Math.round(x * rate));
  const cycles = length / rate;
  // From just before the loop every oscillator goes round a whole number of times in it, so that it closes by itself.
  // The key moves by a few cents for it, which its playback takes back; four, for oscillators two octaves below
  const played = midi(Math.max(1, Math.round((hz(note) * cycles) / 4)) * 4 / cycles);
  const context = new OfflineAudioContext(2, from + length, rate);
  const voice = new ZenithSynth(context);
  voice.loadPreset({ ...preset, voiceMode: 'mono', portamento: 0, masterVolume: 1, amplitudeEnvelope: { delay: 0, attack: 0.001, hold: 0, decay: 0.001, sustain: 1, release: 1, velocitySensitivity: 0 } });
  voice.masterGain.connect(context.destination);
  voice.noteOn(played, PLAYED, 0);
  voice.oscillators.forEach((slot, i) => {
    const cents = slot?.cents || [preset.oscillators[i]?.detune || 0];
    (slot?.oscillators || [slot]).forEach((osc, k) => {
      if (!osc?.frequency) return; // noise
      const ratio = 2 ** (cents[k] / 1200);
      osc.frequency.setValueAtTime(Math.max(1, Math.round(osc.frequency.value * ratio * cycles)) / cycles / ratio, loop.from - SEAM);
    });
  });
  const buffer = await context.startRendering();
  // What does not repeat, noise and slow movement, slides over from the end into the beginning
  const seam = Math.round(SEAM * rate);
  for (let c = 0; c < 2; c++) {
    const x = buffer.getChannelData(c);
    for (let i = 0; i < seam; i++) {
      const at = from + length - seam + i;
      const mix = (i + 1) / seam;
      x[at] = x[at] * (1 - mix) + x[at - length] * mix;
    }
  }
  return { buffer, note: played, loopStart: from / rate, loopEnd: (from + length) / rate };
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
      task.done(await record(task.preset, task.zone, task.rate));
    } catch (error) {
      console.warn('A note could not be recorded:', error);
      task.done(null);
    }
    await new Promise((next) => { setTimeout(next); }); // the studio gets to breathe
  }
  working--;
}

class NoteBank {
  constructor(key, preset, rate) {
    Object.assign(this, { key, preset, rate, users: 0, zones: new Map() });
  }

  /** The recording for a key, or null while there is none; asking for it moves it to the front. */
  find(note) {
    const zone = zoneOf(note);
    const found = this.zones.get(zone);
    if (!found?.recording) this.want(zone, true);
    return found?.recording || null;
  }

  /** Records a zone, if that has not been done or asked for. */
  want(zone, soon = false) {
    let entry = this.zones.get(zone);
    if (!entry) {
      entry = { recording: null };
      entry.ready = new Promise((done) => {
        entry.task = { bank: this, preset: this.preset, rate: this.rate, zone, done: (recording) => { entry.recording = recording; entry.task = null; done(recording); } };
      });
      this.zones.set(zone, entry);
      waiting.push(entry.task);
      work();
    }
    const at = waiting.indexOf(entry.task);
    if (soon && at > 0) waiting.unshift(...waiting.splice(at, 1));
    return entry.ready;
  }

  /** Recorded for these notes, first of all. */
  prepare(notes) {
    return Promise.all([...new Set(notes.map(zoneOf))].reverse().map((zone) => this.want(zone, true)));
  }

  /** And then outward from home. */
  prepareAround(home) {
    const zones = [];
    for (let away = 0; away <= AROUND; away += APART) zones.push(zoneOf(home - away), zoneOf(home + away));
    return Promise.all(zones.map((zone) => this.want(zone)));
  }

  release() {
    this.users--;
    if (this.users) return;
    for (const [zone, { task }] of this.zones) {
      const at = waiting.indexOf(task);
      if (at < 0) continue;
      waiting.splice(at, 1);
      this.zones.delete(zone);
      task.done(null);
    }
    clearTimeout(this.leaving);
    this.leaving = setTimeout(() => !this.users && banks.delete(this.key), KEEP_MS);
  }

  get bytes() {
    return [...this.zones.values()].reduce((sum, { recording }) => sum + (recording ? recording.buffer.length * 8 : 0), 0);
  }
}

const banks = new Map();

/** The recordings of a sound, shared by everything that plays it. Give them back with release(). */
export function openBank(preset, rate) {
  const { oscillators, filter, filterEnvelope, fm, lfos, modulation, voicing } = preset;
  const synced = lfosOf(preset).some((lfo) => lfo.tempoSync);
  const key = JSON.stringify([rate, voicing, oscillators, filter, filterEnvelope, fm, lfos, modulation, synced && tempo.bpm]);
  if (!banks.has(key)) banks.set(key, new NoteBank(key, structuredClone(preset), rate));
  const bank = banks.get(key);
  bank.users++;
  return bank;
}

/** For measuring: how much the recordings take, in bytes. */
export const recordedBytes = () => [...banks.values()].reduce((sum, bank) => sum + bank.bytes, 0);
