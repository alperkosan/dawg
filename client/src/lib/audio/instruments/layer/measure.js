/**
 * What a recording and the sound behind it do over the life of a note, taken from offline renders of the real instruments.
 * Runs only while a back is being chosen or drawn; see back.js.
 */
import { kFilters } from '../../dsp/kWeighting.js';
import { getZenithPreset } from '../../synth/zenithPresets.js';
import { MultiSampleInstrument } from '../sample/MultiSampleInstrument.js';
import { ZenithSynthInstrument } from '../synth/ZenithSynthInstrument.js';
import { backLead, backPatch } from './back.js';
import { loadBack, rangeOf, SampledBack } from './SampledBack.js';

export const FRAME = 0.005; // seconds between two points of a curve
export const LIFE = 4; // seconds of a note that are looked at
export const TOUCHED = 90; // velocity
const HOLD = LIFE + 0.15; // a little longer, so the last point does not mix with letting go
const TAIL = 1.6;
const SETTLE = 0.25; // filters and effects find their place before the note
/** Starts that are measured; the ones between are interpolated. */
const ATTACKS = [0.02, 0.08, 0.3, 1, 2.2];
const BRIGHT_HZ = 2200;
const BRIGHTER = 10; // dB the back may be brighter than the recording before it is darkened
const DARKEST = -18;

const REACH = 9; // semitones to both sides of home that are measured
const LOWEST_MELODY = 48; // an instrument that lives below plays bass
const hz = (note) => 440 * 2 ** ((note - 69) / 12);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const sum = (list) => list.reduce((a, x) => a + x, 0);

/** K-weighted power of every frame, both channels together. */
function powerOf(channels, rate, from) {
  const size = Math.round(FRAME * rate);
  const power = new Float64Array(Math.floor((channels[0].length - from) / size));
  const [[b0, b1, b2, a1, a2], [, , , c1, c2]] = kFilters(rate);
  for (const x of channels) {
    let s1 = 0; let s2 = 0; let t1 = 0; let t2 = 0;
    for (let f = 0, i = from; f < power.length; f++) {
      let total = 0;
      for (const end = i + size; i < end; i++) {
        const shelf = b0 * x[i] + s1;
        s1 = b1 * x[i] - a1 * shelf + s2;
        s2 = b2 * x[i] - a2 * shelf;
        const y = shelf + t1;
        t1 = -2 * shelf - c1 * y + t2;
        t2 = shelf - c2 * y;
        total += y * y;
      }
      power[f] += total / size;
    }
  }
  return power;
}

const average = (curves) => Float64Array.from({ length: Math.min(...curves.map((c) => c.length)) }, (_, i) => sum(curves.map((c) => c[i])) / curves.length);

/** Power as level, smoothed the way it is heard: 15 ms at the start of a note, longer later on. */
function levelOf(power) {
  const total = new Float64Array(power.length + 1);
  power.forEach((p, i) => { total[i + 1] = total[i] + p; });
  return power.map((_, i) => {
    const reach = clamp(Math.round(i * 0.16), 1, 24);
    const [a, b] = [Math.max(0, i - reach), Math.min(power.length, i + reach + 1)];
    return Math.sqrt((total[b] - total[a]) / (b - a));
  });
}

// One render is set up at a time, with a breath in between: the song may be playing
let queue = Promise.resolve();
const breath = () => (queue = queue.then(() => new Promise((done) => { setTimeout(done); })));
async function render(rate, seconds, play) {
  await breath();
  const context = new OfflineAudioContext(2, Math.ceil(seconds * rate), rate);
  await play(context);
  const sound = await context.startRendering();
  await breath();
  return [sound.getChannelData(0), sound.getChannelData(1)];
}

const single = (rate, make, note, lead) => render(rate, SETTLE + HOLD + TAIL, async (context) => {
  const instrument = await make(context);
  instrument.output.connect(context.destination);
  instrument.noteOn(note, TOUCHED, SETTLE - lead);
  instrument.noteOff(note, SETTLE + HOLD - lead);
}).then((channels) => powerOf(channels, rate, Math.round(SETTLE * rate)));

/** How much of the sound lies above BRIGHT_HZ, in dB. */
async function brightness(rate, make, note, lead) {
  const energy = async (filtered) => {
    const channels = await render(rate, SETTLE + 2, async (context) => {
      const instrument = await make(context);
      let end = instrument.output;
      for (let i = 0; filtered && i < 2; i++) {
        const pass = context.createBiquadFilter();
        pass.type = 'highpass';
        pass.frequency.value = BRIGHT_HZ;
        end = end.connect(pass);
      }
      end.connect(context.destination);
      instrument.noteOn(note, TOUCHED, SETTLE - lead);
    });
    return sum(channels.map((x) => x.reduce((a, v) => a + v * v, 0)));
  };
  const [above, all] = await Promise.all([energy(true), energy(false)]);
  return 10 * Math.log10(above / (all + 1e-15) + 1e-15);
}

/** The recording as it was made: no envelope of ours, only the way it is let go. */
const plain = (data) => ({ ...data, back: undefined, envelopeEnabled: true, attack: data.envelopeEnabled ? data.attack : 0, decay: 0, sustain: 100, release: data.envelopeEnabled ? data.release : 200 });

async function player(Instrument, data, context, ...rest) {
  const instrument = new Instrument(data, context, ...rest);
  await instrument.initialize();
  return instrument;
}

/** Where an instrument is at home: the middle of what was recorded of it. */
export function homeOf(multiSamples) {
  const notes = multiSamples.map((s) => s.midiNote);
  return Math.round((Math.min(...notes) + Math.max(...notes)) / 2);
}

/** How far a back that is played around `home` sounds from where it should, for an octave. */
function awayFrom({ presetName, voicing, recording }, wanted, home) {
  if (recording) {
    const [low, high] = rangeOf(recording);
    // Under a bass it plays the same notes. Else halfway to where it has its body, a cello lower than a flute,
    // and where all that is played around it was recorded
    const best = wanted === home ? clamp(home, low, high) : clamp((wanted + (low + high) / 2) / 2, low + REACH, high - REACH);
    return (octave) => Math.abs(home + 12 * octave - best);
  }
  const loudest = getZenithPreset(presetName, voicing).oscillators.filter((o) => o.enabled).reduce((a, o) => (o.level > a.level ? o : a));
  return (octave) => Math.abs(home + 12 * ((loudest.octave || 0) + octave) - wanted);
}

/** The octave and the low cut of a back: under a melody it fills the middle, under a bass it plays the same notes. */
export function placeOf(back, home) {
  const bass = home < LOWEST_MELODY;
  const away = awayFrom(back, bass ? home : 60, home);
  return {
    home,
    octave: [0, -1, 1, 2].reduce((best, octave) => (away(octave) < away(best) ? octave : best)),
    cut: bass ? 0 : Math.round(clamp(hz(home - 10), 120, 220) / 10) * 10,
  };
}

const cached = new Map();
/** Measured once per session. */
const once = (key, work) => {
  if (!cached.has(key)) cached.set(key, work().catch((error) => { cached.delete(key); throw error; }));
  return cached.get(key);
};

/** @param {{ data: Object, buffers: Map, rate: number }} front the sampler, its decoded recordings, the sample rate */
function measureFront({ data, buffers, rate }) {
  const sound = plain(data);
  const { multiSamples, attack, pitch = 0, gain = 1, filterCutoff = 20000, sampleStart = 0, velocityCurveType = '' } = sound;
  const id = [rate, multiSamples[0].url, multiSamples.length, attack, pitch, gain, filterCutoff, sampleStart, velocityCurveType].join(' ');
  const make = (context) => player(MultiSampleInstrument, { ...sound }, context, buffers);
  const note = (n) => once(`${id} ${n}`, () => single(rate, make, n, 0));
  // `fit` reckons with a straight fade; a natural one has the energy of one a fifth as long
  const fade = (sound.release / 1000) * (sound.releaseShape === 'natural' ? 0.22 : 1);
  return { release: fade, note, brightness: (n) => once(`${id} ${n} bright`, () => brightness(rate, make, n, 0)) };
}

/** Everything `fit` needs to know about a recording and a sound behind it. `place` keeps an earlier choice. */
export async function measurePair(front, back, place = placeOf(back, homeOf(front.data.multiSamples))) {
  const { rate } = front;
  const { home, octave, cut } = place;
  const lead = backLead(back, rate) / rate;
  const notes = [home - REACH, home, home + REACH];
  const recording = measureFront(front);
  const behind = (note) => note + 12 * octave + Math.round(front.data.pitch || 0);
  const { presetName, voicing, recording: recordings } = back;
  const buffers = recordings && await once(`${rate} ${recordings}`, () => loadBack(back, new OfflineAudioContext(1, 1, rate)));
  const make = (attack, dark) => (context) => {
    const patch = backPatch({ ...back, fit: { cut, dark, attack } });
    if (recordings) return player(SampledBack, { id: 'back', recording: recordings, ...patch }, context, buffers);
    return player(ZenithSynthInstrument, { id: 'back', name: presetName, type: 'zenith', presetName, voicing, ...patch }, context);
  };
  const id = [rate, recordings || `${presetName} ${voicing}`, behind(home), cut].join(' ');

  let { dark } = place;
  if (dark === undefined) {
    const [ours, theirs] = cut ? await Promise.all([recording.brightness(home), once(`${id} bright`, () => brightness(rate, make(0.08, 0), behind(home), lead))]) : [0, 0];
    dark = cut ? Math.round(clamp(ours + BRIGHTER - theirs, DARKEST, 0)) : 0;
  }
  const [heard, backs] = await Promise.all([
    Promise.all(notes.map(recording.note)),
    once(`${id} ${dark}`, () => Promise.all(ATTACKS.map((attack) => Promise.all(notes.map((n) => single(rate, make(attack, dark), behind(n), lead)))))),
  ]);

  const frames = Math.round(LIFE / FRAME);
  const middle = backs[0].map((power) => sum([...power.subarray(100, 500)]));
  const end = Math.round(HOLD / FRAME);
  const held = average(backs[0].map((power) => power.slice(end - 20, end)));
  return {
    place: { home, octave, cut, dark },
    release: recording.release,
    note: recording.note,
    front: levelOf(average(heard)).slice(0, frames),
    // The body of the sound without the ramp of its attack, for every measured attack
    bodies: ATTACKS.map((attack, i) => ({ attack, level: levelOf(average(backs[i])).slice(0, frames).map((x, f) => x / clamp(((f + 0.5) * FRAME) / attack, 0.12, 1)) })),
    // How the three notes differ from their average, and what stays after a key is let go
    notes,
    shares: middle.map((x) => (3 * x) / sum(middle)),
    tail: average(backs[0].map((power) => power.slice(end))).map((x) => (x * held.length) / sum([...held])),
  };
}
