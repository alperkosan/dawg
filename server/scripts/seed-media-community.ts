/**
 * Seed realistic underground producer community for live 1-to-1 Media & Studio testing.
 *
 * Creates (idempotently):
 * - 5 producer accounts (password: DawgTest123!)
 * - 6 synthesized stereo WAV preview tracks in client/public/audio/previews/
 * - 6 public playable DAWG projects + 1 public remix project
 * - Follows, likes, threaded comments + replies, shares, views, and notifications
 *
 * Run with: npm run seed:media
 */

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import bcrypt from 'bcrypt';
import { getDatabase, closeDatabase } from '../src/services/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PREVIEW_DIRS = Array.from(
  new Set([
    path.resolve(__dirname, '../../client/public/audio/previews'),
    'C:\\Users\\swag\\Documents\\Codex\\2026-11-29\\pc\\dawg\\client\\public\\audio\\previews',
  ])
);

const DEMO_PASSWORD = 'DawgTest123!';

interface SeedUser {
  email: string;
  username: string;
  displayName: string;
  bio: string;
}

const SEED_USERS: SeedUser[] = [
  {
    email: 'kurt@dawg.studio',
    username: 'kurt_808',
    displayName: 'Kurt 808',
    bio: 'İstanbul yeraltı drill, karanlık 808 slide ve gece seansı prodüksiyonları.',
  },
  {
    email: 'gece@dawg.studio',
    username: 'gece_seansi',
    displayName: 'Gece Seansı',
    bio: 'Analog tape dokulu boombap, kirli davullar ve gece yarısı loop kayıtları.',
  },
  {
    email: 'kara@dawg.studio',
    username: 'kara_synth',
    displayName: 'Kara Synth',
    bio: 'Sodyum ışığı altında karanlık synth, endüstriyel bas ve warehouse techno.',
  },
  {
    email: 'mina@dawg.studio',
    username: 'mina_beats',
    displayName: 'Mina Beats',
    bio: 'Melodik trap, lo-fi piyano akorları ve minimal gece R&B altyapıları.',
  },
  {
    email: 'volkan@dawg.studio',
    username: 'volkan_dsp',
    displayName: 'Volkan DSP',
    bio: 'Halftime DnB, sub tasarım ve kırık ritim deneyleri.',
  },
];

interface BeatSpec {
  slug: string;
  authorUsername: string;
  title: string;
  description: string;
  bpm: number;
  keySignature: string;
  rootMidi: number;
  scaleIntervals: number[];
  style: 'drill' | 'boombap' | 'techno' | 'trap' | 'dnb' | 'anthem';
  kickSteps: number[];
  snareSteps: number[];
  hatSteps: number[];
  bassNotes: { step: number; midi: number; durSteps: number }[];
  chordNotes: { step: number; midis: number[]; durSteps: number }[];
  playCount: number;
  hoursAgo: number;
}

const SEED_PROJECTS: BeatSpec[] = [
  {
    slug: 'gece-vardiyasi',
    authorUsername: 'kurt_808',
    title: 'Gece Vardiyası',
    description: 'Karanlık İstanbul drill altyapısı. Kaymalı 808 bas, kırık hi-hat roll ve soğuk piyano dokusu.',
    bpm: 142,
    keySignature: 'F Minor',
    rootMidi: 41, // F2
    scaleIntervals: [0, 2, 3, 5, 7, 8, 10],
    style: 'drill',
    kickSteps: [0, 10, 14, 16, 26, 30],
    snareSteps: [8, 24],
    hatSteps: [0, 3, 6, 8, 11, 14, 15, 16, 19, 22, 24, 27, 29, 30, 31],
    bassNotes: [
      { step: 0, midi: 41, durSteps: 8 },
      { step: 10, midi: 41, durSteps: 4 },
      { step: 14, midi: 44, durSteps: 2 },
      { step: 16, midi: 39, durSteps: 8 },
      { step: 26, midi: 48, durSteps: 4 },
      { step: 30, midi: 41, durSteps: 2 },
    ],
    chordNotes: [
      { step: 0, midis: [65, 68, 72], durSteps: 14 },
      { step: 16, midis: [63, 67, 70], durSteps: 14 },
    ],
    playCount: 184,
    hoursAgo: 2,
  },
  {
    slug: 'ac-kurtlar-001',
    authorUsername: 'kurt_808',
    title: 'Aç Kurtlar 001',
    description: 'Sert 808 vuruşlu ana seans. Minimal melodi, maksimum sub basınç. Remixlemeye açık.',
    bpm: 140,
    keySignature: 'E Minor',
    rootMidi: 40, // E2
    scaleIntervals: [0, 2, 3, 5, 7, 8, 10],
    style: 'anthem',
    kickSteps: [0, 6, 16, 22, 28],
    snareSteps: [8, 24],
    hatSteps: [0, 2, 4, 6, 8, 10, 12, 14, 15, 16, 18, 20, 22, 24, 26, 28, 30, 31],
    bassNotes: [
      { step: 0, midi: 40, durSteps: 6 },
      { step: 6, midi: 43, durSteps: 8 },
      { step: 16, midi: 40, durSteps: 6 },
      { step: 22, midi: 47, durSteps: 6 },
      { step: 28, midi: 45, durSteps: 4 },
    ],
    chordNotes: [
      { step: 0, midis: [64, 67, 71], durSteps: 8 },
      { step: 8, midis: [62, 67, 71], durSteps: 8 },
      { step: 16, midis: [60, 64, 67], durSteps: 8 },
      { step: 24, midis: [59, 64, 66], durSteps: 8 },
    ],
    playCount: 312,
    hoursAgo: 5,
  },
  {
    slug: 'beton-yagmuru',
    authorUsername: 'gece_seansi',
    title: 'Beton Yağmuru',
    description: '92 BPM kirli boombap. Tozlu snare, sıcak rhodes akorları ve hafif swing hissiyatı.',
    bpm: 92,
    keySignature: 'D Minor',
    rootMidi: 38, // D2
    scaleIntervals: [0, 2, 3, 5, 7, 8, 10],
    style: 'boombap',
    kickSteps: [0, 7, 10, 16, 22, 26],
    snareSteps: [4, 12, 20, 28],
    hatSteps: [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30],
    bassNotes: [
      { step: 0, midi: 38, durSteps: 8 },
      { step: 10, midi: 41, durSteps: 6 },
      { step: 16, midi: 36, durSteps: 8 },
      { step: 26, midi: 43, durSteps: 6 },
    ],
    chordNotes: [
      { step: 0, midis: [62, 65, 69, 72], durSteps: 12 },
      { step: 16, midis: [60, 64, 67, 71], durSteps: 12 },
    ],
    playCount: 147,
    hoursAgo: 9,
  },
  {
    slug: 'sodyum-isigi',
    authorUsername: 'kara_synth',
    title: 'Sodyum Işığı',
    description: '128 BPM karanlık depo techno. Sürekli 4x4 kick, asit filtreli bas ve soğuk arpej.',
    bpm: 128,
    keySignature: 'A Minor',
    rootMidi: 45, // A2
    scaleIntervals: [0, 2, 3, 5, 7, 8, 10],
    style: 'techno',
    kickSteps: [0, 4, 8, 12, 16, 20, 24, 28],
    snareSteps: [4, 12, 20, 28],
    hatSteps: [2, 6, 10, 14, 18, 22, 26, 30],
    bassNotes: [
      { step: 0, midi: 45, durSteps: 2 },
      { step: 2, midi: 45, durSteps: 2 },
      { step: 6, midi: 48, durSteps: 2 },
      { step: 8, midi: 45, durSteps: 2 },
      { step: 14, midi: 52, durSteps: 2 },
      { step: 16, midi: 45, durSteps: 2 },
      { step: 20, midi: 43, durSteps: 4 },
      { step: 26, midi: 48, durSteps: 2 },
      { step: 30, midi: 50, durSteps: 2 },
    ],
    chordNotes: [
      { step: 0, midis: [69, 72, 76], durSteps: 6 },
      { step: 16, midis: [67, 71, 74], durSteps: 6 },
    ],
    playCount: 229,
    hoursAgo: 14,
  },
  {
    slug: 'kirik-ayna',
    authorUsername: 'mina_beats',
    title: 'Kırık Ayna',
    description: 'Gece geç saat melodik trap. Geniş pad akorları ve yumuşak nylon gitar üst melodisi.',
    bpm: 136,
    keySignature: 'C# Minor',
    rootMidi: 37, // C#2
    scaleIntervals: [0, 2, 3, 5, 7, 8, 10],
    style: 'trap',
    kickSteps: [0, 10, 16, 26],
    snareSteps: [8, 24],
    hatSteps: [0, 2, 4, 6, 7, 8, 10, 12, 14, 16, 18, 20, 22, 23, 24, 26, 28, 30],
    bassNotes: [
      { step: 0, midi: 37, durSteps: 10 },
      { step: 10, midi: 40, durSteps: 6 },
      { step: 16, midi: 44, durSteps: 10 },
      { step: 26, midi: 42, durSteps: 6 },
    ],
    chordNotes: [
      { step: 0, midis: [61, 64, 68], durSteps: 16 },
      { step: 16, midis: [64, 68, 71], durSteps: 16 },
    ],
    playCount: 196,
    hoursAgo: 20,
  },
  {
    slug: 'alt-gecit-sub',
    authorUsername: 'volkan_dsp',
    title: 'Alt Geçit Sub',
    description: '164 BPM halftime bas denemesi. Derin reese sub, keskin rim vuruşları ve karanlık atmosfer.',
    bpm: 164,
    keySignature: 'G Minor',
    rootMidi: 43, // G2
    scaleIntervals: [0, 2, 3, 5, 7, 8, 10],
    style: 'dnb',
    kickSteps: [0, 14, 16, 28],
    snareSteps: [8, 24],
    hatSteps: [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30],
    bassNotes: [
      { step: 0, midi: 43, durSteps: 12 },
      { step: 14, midi: 46, durSteps: 2 },
      { step: 16, midi: 41, durSteps: 10 },
      { step: 28, midi: 43, durSteps: 4 },
    ],
    chordNotes: [
      { step: 0, midis: [67, 70, 74], durSteps: 12 },
      { step: 16, midis: [65, 69, 72], durSteps: 12 },
    ],
    playCount: 118,
    hoursAgo: 32,
  },
];

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function midiToNoteName(midi: number): string {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const octave = Math.floor(midi / 12) - 1;
  return `${names[midi % 12]}${octave}`;
}

/**
 * Synthesize an authentic 8-second stereo 44.1kHz WAV preview matching the project's BPM, key, and rhythm.
 */
function synthesizeBeatWav(spec: BeatSpec): { buffer: Buffer; durationSec: number } {
  const sampleRate = 44100;
  const numChannels = 2;
  const stepSec = 60 / spec.bpm / 4; // 16th note
  const loopSteps = 32; // 2 bars
  const totalLoops = Math.max(2, Math.round(8 / (loopSteps * stepSec)));
  const totalSteps = loopSteps * totalLoops;
  const durationSec = Math.round(totalSteps * stepSec);
  const totalSamples = Math.floor(totalSteps * stepSec * sampleRate);

  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  // Deterministic pseudo-random noise for hats/snare
  let seed = 1337 + spec.bpm * 17;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let loop = 0; loop < totalLoops; loop++) {
    const loopOffsetSteps = loop * loopSteps;

    // 1. Kicks (pitch-dropping sine + transient punch)
    for (const step of spec.kickSteps) {
      const startSample = Math.floor((loopOffsetSteps + step) * stepSec * sampleRate);
      const len = Math.floor(0.28 * sampleRate);
      let phase = 0;
      for (let i = 0; i < len && startSample + i < totalSamples; i++) {
        const t = i / sampleRate;
        const freq = 46 + 135 * Math.exp(-t * 34);
        phase += (2 * Math.PI * freq) / sampleRate;
        const env = Math.exp(-t * 11) * Math.min(1, t / 0.002);
        const click = Math.exp(-t * 180) * 0.35;
        const sample = (Math.sin(phase) * 0.72 + click) * env;
        left[startSample + i] += sample;
        right[startSample + i] += sample;
      }
    }

    // 2. Snares / Claps
    for (const step of spec.snareSteps) {
      const startSample = Math.floor((loopOffsetSteps + step) * stepSec * sampleRate);
      const len = Math.floor(0.22 * sampleRate);
      let lp = 0;
      for (let i = 0; i < len && startSample + i < totalSamples; i++) {
        const t = i / sampleRate;
        const noise = rand();
        lp = lp * 0.65 + noise * 0.35;
        const hp = noise - lp;
        const body = Math.sin(2 * Math.PI * 195 * t) * Math.exp(-t * 28) * 0.42;
        const snap = hp * Math.exp(-t * 19) * 0.55;
        const s = (body + snap) * 0.78;
        left[startSample + i] += s * 0.96;
        right[startSample + i] += s * 1.04;
      }
    }

    // 3. Hi-Hats
    for (const step of spec.hatSteps) {
      const startSample = Math.floor((loopOffsetSteps + step) * stepSec * sampleRate);
      const len = Math.floor(0.065 * sampleRate);
      const pan = step % 2 === 0 ? 0.35 : -0.35;
      let prev = 0;
      for (let i = 0; i < len && startSample + i < totalSamples; i++) {
        const t = i / sampleRate;
        const n = rand();
        const hp = n - prev * 0.85;
        prev = n;
        const env = Math.exp(-t * 72);
        const s = hp * env * 0.24;
        left[startSample + i] += s * (1 - pan * 0.4);
        right[startSample + i] += s * (1 + pan * 0.4);
      }
    }

    // 4. 808 / Sub Bass
    for (const note of spec.bassNotes) {
      const startSample = Math.floor((loopOffsetSteps + note.step) * stepSec * sampleRate);
      const dur = note.durSteps * stepSec;
      const len = Math.floor(dur * sampleRate);
      const freq = midiToFreq(note.midi);
      let phase = 0;
      for (let i = 0; i < len && startSample + i < totalSamples; i++) {
        const t = i / sampleRate;
        const slide = spec.style === 'drill' && t > dur * 0.55 ? 1 + ((t - dur * 0.55) / dur) * 0.35 : 1;
        phase += (2 * Math.PI * freq * slide) / sampleRate;
        const attack = Math.min(1, t / 0.008);
        const release = Math.min(1, (dur - t) / 0.03);
        const decay = Math.exp(-t * 2.2);
        const raw = Math.sin(phase) + 0.22 * Math.sin(phase * 2);
        const saturated = Math.tanh(raw * 1.6) * 0.44 * attack * release * (0.4 + 0.6 * decay);
        left[startSample + i] += saturated;
        right[startSample + i] += saturated;
      }
    }

    // 5. Darkroom Minor Chords / Synth Pluck
    for (const chord of spec.chordNotes) {
      const startSample = Math.floor((loopOffsetSteps + chord.step) * stepSec * sampleRate);
      const dur = chord.durSteps * stepSec;
      const len = Math.floor(dur * sampleRate);
      const chordScale = 0.14 / Math.max(1, chord.midis.length);
      for (let nIdx = 0; nIdx < chord.midis.length; nIdx++) {
        const freq = midiToFreq(chord.midis[nIdx]);
        const detuneL = 1 - 0.0022 * (nIdx - 1);
        const detuneR = 1 + 0.0022 * (nIdx - 1);
        for (let i = 0; i < len && startSample + i < totalSamples; i++) {
          const t = i / sampleRate;
          const env = Math.min(1, t / 0.025) * Math.exp(-t * 1.7) * Math.min(1, (dur - t) / 0.04);
          const waveL = Math.sin(2 * Math.PI * freq * detuneL * t) + 0.35 * Math.sin(4 * Math.PI * freq * detuneL * t);
          const waveR = Math.sin(2 * Math.PI * freq * detuneR * t) + 0.35 * Math.sin(4 * Math.PI * freq * detuneR * t);
          left[startSample + i] += waveL * env * chordScale;
          right[startSample + i] += waveR * env * chordScale;
        }
      }
    }
  }

  // Soft-clip master limiter + 16-bit PCM WAV encoding
  const dataBytes = totalSamples * numChannels * 2;
  const wav = Buffer.alloc(44 + dataBytes);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + dataBytes, 4);
  wav.write('WAVE', 8);
  wav.write('fmt ', 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(numChannels, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * numChannels * 2, 28);
  wav.writeUInt16LE(numChannels * 2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(dataBytes, 40);

  let offset = 44;
  for (let i = 0; i < totalSamples; i++) {
    // Gentle fade-out on last 150ms
    const tail = totalSamples - i < 6600 ? (totalSamples - i) / 6600 : 1;
    const sL = Math.tanh(left[i] * 0.9) * 0.88 * tail;
    const sR = Math.tanh(right[i] * 0.9) * 0.88 * tail;
    wav.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sL * 32767))), offset);
    wav.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sR * 32767))), offset + 2);
    offset += 4;
  }

  return { buffer: wav, durationSec };
}

/**
 * Build a genuine playable DAWG project_data structure so "Stüdyoda Aç" works immediately.
 */
function buildPlayableProjectData(spec: BeatSpec) {
  const now = new Date().toISOString();

  const patternData: Record<string, any[]> = {
    'inst-kick': spec.kickSteps.map((step, i) => ({
      id: `n-kick-${i}`,
      time: step,
      pitch: 'C4',
      velocity: 0.92,
      length: 1,
    })),
    'inst-snare': spec.snareSteps.map((step, i) => ({
      id: `n-snare-${i}`,
      time: step,
      pitch: 'C4',
      velocity: 0.88,
      length: 1,
    })),
    'inst-hat': spec.hatSteps.map((step, i) => ({
      id: `n-hat-${i}`,
      time: step,
      pitch: 'C4',
      velocity: step % 2 === 0 ? 0.72 : 0.48,
      length: 1,
    })),
    'inst-808': spec.bassNotes.map((n, i) => ({
      id: `n-808-${i}`,
      time: n.step,
      pitch: midiToNoteName(n.midi),
      velocity: 0.9,
      length: n.durSteps,
    })),
    'inst-keys': spec.chordNotes.flatMap((c, ci) =>
      c.midis.map((m, mi) => ({
        id: `n-key-${ci}-${mi}`,
        time: c.step,
        pitch: midiToNoteName(m),
        velocity: 0.68,
        length: c.durSteps,
      }))
    ),
  };

  return {
    metadata: {
      version: '1.0.0',
      dawg_version: '0.0.0',
      created_at: now,
      updated_at: now,
      bpm: spec.bpm,
      time_signature: '4/4',
      key_signature: spec.keySignature,
    },
    instruments: [
      { id: 'inst-kick', name: 'Kick', type: 'sample', url: '/audio/samples/drums/kick.wav', mixerTrackId: 'track-1', color: '#D9462F' },
      { id: 'inst-snare', name: 'Snare', type: 'sample', url: '/audio/samples/drums/snare.wav', mixerTrackId: 'track-2', color: '#D99B43' },
      { id: 'inst-hat', name: 'Hi-Hat', type: 'sample', url: '/audio/samples/drums/hihat.wav', mixerTrackId: 'track-3', color: '#F2EFEA' },
      { id: 'inst-808', name: '808 Sub', type: 'sample', url: '/audio/samples/drums/808.wav', mixerTrackId: 'track-4', color: '#E06236' },
      { id: 'inst-keys', name: 'Dark Piano', type: 'sample', url: '/audio/samples/instruments/piano/C4.ogg', mixerTrackId: 'track-5', color: '#6F7891' },
    ],
    patterns: {
      'pattern-1': {
        id: 'pattern-1',
        name: `${spec.title} — Main`,
        data: patternData,
        length: 32,
        settings: { quantization: '16n' },
      },
    },
    pattern_order: ['pattern-1'],
    active_pattern_id: 'pattern-1',
    arrangement: {
      tracks: Array.from({ length: 8 }, (_, i) => ({
        id: `arr-track-${i + 1}`,
        name: `Track ${i + 1}`,
        height: 80,
        volume: 1.0,
        pan: 0,
        muted: false,
        solo: false,
        locked: false,
        collapsed: false,
      })),
      clips: [],
      markers: [],
      loop_regions: [],
    },
    mixer: {
      tracks: Array.from({ length: 8 }, (_, i) => ({
        id: `track-${i + 1}`,
        name: ['Kick', 'Snare', 'Hi-Hat', '808 Sub', 'Keys', 'FX 1', 'FX 2', 'Aux'][i],
        type: 'track',
        volume: 0,
        pan: 0,
        muted: false,
        solo: false,
        color: ['#D9462F', '#D99B43', '#9A958D', '#E06236', '#6F7891'][i % 5],
        output: 'master',
        sends: [],
        insertEffects: [],
        eq: { enabled: false, lowGain: 0, midGain: 0, highGain: 0 },
      })),
      send_channels: [],
      master: {
        volume: 0,
        pan: 0,
        muted: false,
        solo: false,
        insertEffects: [],
        eq: { enabled: false, lowGain: 0, midGain: 0, highGain: 0 },
      },
    },
    timeline: {
      total_beats: 32,
      total_bars: 2,
      zoom: { x: 1, y: 1 },
      snap_mode: 'grid',
      grid_size: '1/4',
    },
    audio_assets: [],
    workspace: {
      viewMode: 'pattern',
      selectedTrackId: null,
      selectedClipIds: [],
    },
  };
}

async function seedMediaCommunity() {
  const db = getDatabase();
  console.log('🐺 Seeding DAWG Underground Media Community...');

  // 1. Ensure previews dir(s) and generate WAV files
  for (const dir of PREVIEW_DIRS) {
    await fs.mkdir(dir, { recursive: true });
  }
  const previewMeta = new Map<string, { url: string; duration: number }>();

  for (const spec of SEED_PROJECTS) {
    const filename = `${spec.slug}.wav`;
    const { buffer, durationSec } = synthesizeBeatWav(spec);
    for (const dir of PREVIEW_DIRS) {
      await fs.writeFile(path.join(dir, filename), buffer);
    }
    previewMeta.set(spec.slug, {
      url: `/audio/previews/${filename}`,
      duration: durationSec,
    });
    console.log(`  🎵 Generated preview audio: ${filename} (${durationSec}s, ${(buffer.length / 1024).toFixed(0)} KB)`);
  }

  // 2. Upsert 5 sample producer users
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const userIdsByUsername = new Map<string, string>();

  for (const u of SEED_USERS) {
    const existing = await db.query(
      'SELECT id FROM users WHERE email = $1 OR username = $2 LIMIT 1',
      [u.email, u.username]
    );

    let userId: string;
    if (existing.rows.length > 0) {
      userId = existing.rows[0].id;
      await db.query(
        `UPDATE users
         SET display_name = $1, bio = $2, password_hash = $3, is_active = true, is_verified = true
         WHERE id = $4`,
        [u.displayName, u.bio, passwordHash, userId]
      );
    } else {
      const inserted = await db.query(
        `INSERT INTO users (email, username, password_hash, display_name, bio, is_verified, is_active)
         VALUES ($1, $2, $3, $4, $5, true, true)
         RETURNING id`,
        [u.email, u.username, passwordHash, u.displayName, u.bio]
      );
      userId = inserted.rows[0].id;
    }

    userIdsByUsername.set(u.username, userId);
    console.log(`  👤 Producer ready: @${u.username} (${u.email})`);
  }

  // 3. Upsert 6 public playable projects
  const projectIdsBySlug = new Map<string, string>();

  for (const spec of SEED_PROJECTS) {
    const ownerId = userIdsByUsername.get(spec.authorUsername)!;
    const preview = previewMeta.get(spec.slug)!;
    const projectData = buildPlayableProjectData(spec);

    const existing = await db.query(
      'SELECT id FROM projects WHERE user_id = $1 AND title = $2 AND deleted_at IS NULL LIMIT 1',
      [ownerId, spec.title]
    );

    let projectId: string;
    if (existing.rows.length > 0) {
      projectId = existing.rows[0].id;
      await db.query(
        `UPDATE projects
         SET description = $1,
             bpm = $2,
             key_signature = $3,
             time_signature = '4/4',
             project_data = $4,
             is_public = true,
             is_unlisted = false,
             play_count = $5,
             preview_audio_url = $6,
             preview_audio_duration = $7,
             preview_audio_status = 'ready',
             preview_audio_rendered_at = NOW(),
             published_at = COALESCE(published_at, NOW() - ($8 || ' hours')::interval),
             updated_at = NOW()
         WHERE id = $9`,
        [
          spec.description,
          spec.bpm,
          spec.keySignature,
          JSON.stringify(projectData),
          spec.playCount,
          preview.url,
          preview.duration,
          String(spec.hoursAgo),
          projectId,
        ]
      );
    } else {
      const inserted = await db.query(
        `INSERT INTO projects (
          user_id, title, description, bpm, key_signature, time_signature,
          project_data, version, is_public, is_unlisted, play_count,
          preview_audio_url, preview_audio_duration, preview_audio_status,
          preview_audio_rendered_at, published_at, created_at, updated_at
        )
        VALUES (
          $1, $2, $3, $4, $5, '4/4',
          $6, 1, true, false, $7,
          $8, $9, 'ready',
          NOW(), NOW() - ($10 || ' hours')::interval, NOW() - ($10 || ' hours')::interval, NOW()
        )
        RETURNING id`,
        [
          ownerId,
          spec.title,
          spec.description,
          spec.bpm,
          spec.keySignature,
          JSON.stringify(projectData),
          spec.playCount,
          preview.url,
          preview.duration,
          String(spec.hoursAgo),
        ]
      );
      projectId = inserted.rows[0].id;

      await db.query(
        `INSERT INTO project_collaborators (project_id, user_id, role, can_edit, can_delete, can_share, can_export)
         VALUES ($1, $2, 'owner', true, true, true, true)
         ON CONFLICT (project_id, user_id) DO NOTHING`,
        [projectId, ownerId]
      );
    }

    projectIdsBySlug.set(spec.slug, projectId);
    console.log(`  💿 Project published: "${spec.title}" by @${spec.authorUsername} (${spec.bpm} BPM, ${spec.keySignature})`);
  }

  // 4. Seed a real public Remix project ("Gece Vardiyası (Mina Flip)")
  const originalGeceId = projectIdsBySlug.get('gece-vardiyasi')!;
  const minaId = userIdsByUsername.get('mina_beats')!;
  const remixSpec: BeatSpec = {
    ...SEED_PROJECTS[0],
    slug: 'gece-vardiyasi-mina-flip',
    authorUsername: 'mina_beats',
    title: 'Gece Vardiyası (Mina Flip)',
    description: '@kurt_808 altyapısının daha melodik piyano ve çift zamanlı hi-hat ile yeniden yorumu.',
    bpm: 142,
    playCount: 94,
    hoursAgo: 1,
  };
  const remixWav = synthesizeBeatWav(remixSpec);
  for (const dir of PREVIEW_DIRS) {
    await fs.writeFile(path.join(dir, 'gece-vardiyasi-mina-flip.wav'), remixWav.buffer);
  }

  let remixProjectId: string;
  const existingRemix = await db.query(
    'SELECT id FROM projects WHERE user_id = $1 AND title = $2 AND deleted_at IS NULL LIMIT 1',
    [minaId, remixSpec.title]
  );
  if (existingRemix.rows.length > 0) {
    remixProjectId = existingRemix.rows[0].id;
  } else {
    const insRemix = await db.query(
      `INSERT INTO projects (
        user_id, title, description, bpm, key_signature, time_signature,
        project_data, version, is_public, is_unlisted, play_count,
        preview_audio_url, preview_audio_duration, preview_audio_status,
        preview_audio_rendered_at, published_at, created_at, updated_at
      )
      VALUES ($1, $2, $3, 142, 'F Minor', '4/4', $4, 1, true, false, 94, $5, $6, 'ready', NOW(), NOW() - INTERVAL '1 hour', NOW() - INTERVAL '1 hour', NOW())
      RETURNING id`,
      [
        minaId,
        remixSpec.title,
        remixSpec.description,
        JSON.stringify(buildPlayableProjectData(remixSpec)),
        '/audio/previews/gece-vardiyasi-mina-flip.wav',
        remixWav.durationSec,
      ]
    );
    remixProjectId = insRemix.rows[0].id;
  }
  projectIdsBySlug.set('gece-vardiyasi-mina-flip', remixProjectId);

  await db.query(
    `DELETE FROM project_remixes WHERE original_project_id = $1 AND user_id = $2`,
    [originalGeceId, minaId]
  );
  await db.query(
    `INSERT INTO project_remixes (original_project_id, remix_project_id, user_id, changes_summary, credits)
     VALUES ($1, $2, $3, $4, $5)`,
    [originalGeceId, remixProjectId, minaId, 'Melodik piyano üst katmanı ve yeni hi-hat ritmi eklendi', 'Original by @kurt_808']
  );

  // Clean previous seeded interactions on our seeded projects/users for idempotency
  const seededUserIds = Array.from(userIdsByUsername.values());
  const seededProjectIds = Array.from(projectIdsBySlug.values());

  await db.query('DELETE FROM project_likes WHERE project_id = ANY($1::uuid[]) AND user_id = ANY($2::uuid[])', [seededProjectIds, seededUserIds]);
  await db.query('DELETE FROM project_comments WHERE project_id = ANY($1::uuid[]) AND user_id = ANY($2::uuid[])', [seededProjectIds, seededUserIds]);
  await db.query('DELETE FROM project_shares WHERE project_id = ANY($1::uuid[]) AND user_id = ANY($2::uuid[])', [seededProjectIds, seededUserIds]);
  await db.query('DELETE FROM project_views WHERE project_id = ANY($1::uuid[]) AND user_id = ANY($2::uuid[])', [seededProjectIds, seededUserIds]);
  await db.query('DELETE FROM user_follows WHERE follower_id = ANY($1::uuid[]) AND following_id = ANY($1::uuid[])', [seededUserIds]);
  await db.query('DELETE FROM notifications WHERE user_id = ANY($1::uuid[])', [seededUserIds]);

  // 5. Follows graph
  const follows: [string, string][] = [
    ['kurt_808', 'gece_seansi'],
    ['kurt_808', 'kara_synth'],
    ['kurt_808', 'mina_beats'],
    ['gece_seansi', 'kurt_808'],
    ['gece_seansi', 'mina_beats'],
    ['kara_synth', 'kurt_808'],
    ['kara_synth', 'volkan_dsp'],
    ['mina_beats', 'kurt_808'],
    ['mina_beats', 'gece_seansi'],
    ['volkan_dsp', 'kurt_808'],
    ['volkan_dsp', 'kara_synth'],
  ];

  for (const [follower, following] of follows) {
    await db.query(
      'INSERT INTO user_follows (follower_id, following_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [userIdsByUsername.get(follower), userIdsByUsername.get(following)]
    );
  }

  // 6. Likes across projects
  const likes: [string, string][] = [
    ['ac-kurtlar-001', 'gece_seansi'],
    ['ac-kurtlar-001', 'kara_synth'],
    ['ac-kurtlar-001', 'mina_beats'],
    ['ac-kurtlar-001', 'volkan_dsp'],
    ['gece-vardiyasi', 'gece_seansi'],
    ['gece-vardiyasi', 'mina_beats'],
    ['gece-vardiyasi', 'volkan_dsp'],
    ['sodyum-isigi', 'kurt_808'],
    ['sodyum-isigi', 'volkan_dsp'],
    ['sodyum-isigi', 'mina_beats'],
    ['beton-yagmuru', 'kurt_808'],
    ['beton-yagmuru', 'mina_beats'],
    ['kirik-ayna', 'kurt_808'],
    ['kirik-ayna', 'gece_seansi'],
    ['alt-gecit-sub', 'kara_synth'],
    ['gece-vardiyasi-mina-flip', 'kurt_808'],
  ];

  for (const [slug, liker] of likes) {
    await db.query(
      'INSERT INTO project_likes (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [projectIdsBySlug.get(slug), userIdsByUsername.get(liker)]
    );
  }

  // 7. Threaded Turkish studio comments & replies
  const addComment = async (slug: string, username: string, text: string, parentId: string | null = null) => {
    const res = await db.query(
      `INSERT INTO project_comments (project_id, user_id, parent_id, text)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [projectIdsBySlug.get(slug), userIdsByUsername.get(username), parentId, text]
    );
    return res.rows[0].id as string;
  };

  const c1 = await addComment('gece-vardiyasi', 'mina_beats', 'İkinci bardaki 808 slide çok temiz oturmuş, stüdyoya çekip üstüne piyano denedim 🔥');
  await addComment('gece-vardiyasi', 'kurt_808', 'Flipini dinledim, üst katman acayip hava katmış eline sağlık.', c1);
  await addComment('gece-vardiyasi', 'volkan_dsp', 'Kick ile sub arası faz çok temiz, direkt kulüp sisteminde yürür.');

  const c2 = await addComment('ac-kurtlar-001', 'gece_seansi', 'Hi-hat roll trafiği aşırı iyi, tempo hiç düşmüyor.');
  await addComment('ac-kurtlar-001', 'kara_synth', 'Master tarafında hafif saturation mu var? Sub çok tok geliyor.', c2);

  await addComment('beton-yagmuru', 'kurt_808', 'Gece 03:00 vibe. Snare dokusu tam kaset hissi vermiş.');
  await addComment('sodyum-isigi', 'volkan_dsp', 'Asit bas hattı 16. adımda çok güzel açılıyor.');
  await addComment('kirik-ayna', 'gece_seansi', 'Akor yürüyüşü çok zarif, vokal üstüne direkt oturur.');

  // 8. Shares & Views
  const shares: [string, string, string][] = [
    ['ac-kurtlar-001', 'mina_beats', 'copy_link'],
    ['gece-vardiyasi', 'gece_seansi', 'copy_link'],
    ['sodyum-isigi', 'kurt_808', 'twitter'],
  ];
  for (let i = 0; i < shares.length; i++) {
    const [slug, user, platform] = shares[i];
    const token = `seed_${slug.slice(0, 12)}_${user.slice(0, 8)}_${Date.now().toString(36)}_${i}`;
    await db.query(
      'INSERT INTO project_shares (project_id, user_id, share_token, is_public) VALUES ($1, $2, $3, true)',
      [projectIdsBySlug.get(slug), userIdsByUsername.get(user), token]
    );
    await db.query(
      `INSERT INTO project_interactions (project_id, user_id, interaction_type, data)
       VALUES ($1, $2, 'share', $3)
       ON CONFLICT (project_id, user_id, interaction_type)
       DO UPDATE SET data = $3`,
      [projectIdsBySlug.get(slug), userIdsByUsername.get(user), JSON.stringify({ platform, shareToken: token })]
    );
  }

  for (const pid of seededProjectIds) {
    for (const uid of seededUserIds) {
      await db.query('INSERT INTO project_views (project_id, user_id) VALUES ($1, $2)', [pid, uid]);
    }
  }

  // 9. Notifications for @kurt_808 (primary test account) and @mina_beats
  const kurtId = userIdsByUsername.get('kurt_808')!;
  const notificationsToInsert = [
    {
      userId: kurtId,
      type: 'project_remixed',
      isRead: false,
      data: {
        projectId: originalGeceId,
        originalProjectId: originalGeceId,
        originalProjectTitle: 'Gece Vardiyası',
        remixProjectId,
        remixProjectTitle: 'Gece Vardiyası (Mina Flip)',
        remixedByUserId: minaId,
        remixedByUsername: 'mina_beats',
      },
    },
    {
      userId: kurtId,
      type: 'project_commented',
      isRead: false,
      data: {
        projectId: originalGeceId,
        projectTitle: 'Gece Vardiyası',
        commentedByUserId: userIdsByUsername.get('volkan_dsp'),
        commentedByUsername: 'volkan_dsp',
      },
    },
    {
      userId: kurtId,
      type: 'project_liked',
      isRead: false,
      data: {
        projectId: projectIdsBySlug.get('ac-kurtlar-001'),
        projectTitle: 'Aç Kurtlar 001',
        likedByUserId: userIdsByUsername.get('kara_synth'),
        likedByUsername: 'kara_synth',
      },
    },
    {
      userId: kurtId,
      type: 'user_followed',
      isRead: true,
      data: {
        followerUserId: userIdsByUsername.get('gece_seansi'),
        followerUsername: 'gece_seansi',
      },
    },
    {
      userId: minaId,
      type: 'comment_replied',
      isRead: false,
      data: {
        projectId: originalGeceId,
        projectTitle: 'Gece Vardiyası',
        repliedByUserId: kurtId,
        repliedByUsername: 'kurt_808',
      },
    },
  ];

  for (const n of notificationsToInsert) {
    await db.query(
      'INSERT INTO notifications (user_id, type, data, is_read) VALUES ($1, $2, $3, $4)',
      [n.userId, n.type, JSON.stringify(n.data), n.isRead]
    );
  }

  console.log('\n✅ DAWG Media Community seeded successfully!');
  console.log('   Demo accounts (all use password: DawgTest123!):');
  for (const u of SEED_USERS) {
    console.log(`     • ${u.email}  (@${u.username} — ${u.displayName})`);
  }
  console.log(`   Published projects: ${projectIdsBySlug.size} (with real WAV previews & playable patterns)`);
  console.log(`   Follows: ${follows.length} | Likes: ${likes.length} | Notifications: ${notificationsToInsert.length}`);
}

seedMediaCommunity()
  .then(async () => {
    await closeDatabase();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('❌ Seed failed:', err);
    await closeDatabase();
    process.exit(1);
  });
