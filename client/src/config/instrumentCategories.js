import { INSTRUMENT_TYPES } from './constants';
import { STUDIO_RECORDINGS } from './studioRecordings';

/**
 * 🎹 INSTRUMENT CATEGORIES
 *
 * Playable melodic & studio instruments for DAWG Channel Rack.
 * Note: Drum one-shots live in the File Browser (drag-and-drop onto Channel Rack)
 * and are intentionally excluded from the Add Instrument browser.
 */

export const INSTRUMENT_CATEGORIES = {
  SAMPLER: 'sampler', // Kept for backward compatibility with single-sample drag-and-drop
  ZENITH_SYNTH: 'zenithSynth',
  MULTI_SAMPLER: 'multiSampler',
  VA_SYNTH: 'vaSynth',
  AI_INSTRUMENT: 'aiInstrument',
};

/**
 * Ordered engines displayed inside the Add Instrument browser.
 * Unified flagship architecture: DAWG Nova (all synths) + Studio Sampler (multi-sampled) + AI Instrument.
 * (Legacy VA_SYNTH & SAMPLER stay exported for saved-project backward compatibility.)
 */
export const PICKER_CATEGORIES = [
  INSTRUMENT_CATEGORIES.ZENITH_SYNTH,
  INSTRUMENT_CATEGORIES.MULTI_SAMPLER,
  INSTRUMENT_CATEGORIES.AI_INSTRUMENT,
];

export const CATEGORY_INFO = {
  [INSTRUMENT_CATEGORIES.SAMPLER]: {
    name: 'Sampler',
    description: 'Single sample instruments (dragged from File Browser)',
    engine: 'SingleSampleInstrument',
  },
  [INSTRUMENT_CATEGORIES.ZENITH_SYNTH]: {
    name: 'Nova',
    description: 'Flagship wavetable, FM & stereo FX workstation (Keys, Plucks, Leads, Pads, 808)',
    engine: 'ZenithSynthInstrument',
  },
  [INSTRUMENT_CATEGORIES.MULTI_SAMPLER]: {
    name: 'Sampler',
    description: 'Multi-sampled acoustic & electro-mechanical instruments',
    engine: 'MultiSampleInstrument',
  },
  [INSTRUMENT_CATEGORIES.VA_SYNTH]: {
    name: 'Volt',
    description: 'Classic analog mono/poly synthesizer with warm stereo FX',
    engine: 'VASynthInstrument_v2',
  },
  [INSTRUMENT_CATEGORIES.AI_INSTRUMENT]: {
    name: 'AI Instrument',
    description: 'Generate bespoke playable instruments with AI (text-to-audio)',
    engine: 'AIInstrument',
  },
};

// =========================================================================
// 🥁 LEGACY SAMPLER PRESETS (Not shown in Instrument Picker — drums come from File Browser)
// =========================================================================
export const SAMPLER_PRESETS = {};

// =========================================================================
// 🎹 STUDIO SAMPLER (MULTI-SAMPLED ACOUSTIC & ELECTRO-MECHANICAL)
// =========================================================================
const makeNineKeyMap = (folder) => [
  { url: `/audio/samples/instruments/${folder}/C2.wav`, note: 'C2', midiNote: 36 },
  { url: `/audio/samples/instruments/${folder}/F2.wav`, note: 'F2', midiNote: 41 },
  { url: `/audio/samples/instruments/${folder}/C3.wav`, note: 'C3', midiNote: 48 },
  { url: `/audio/samples/instruments/${folder}/F3.wav`, note: 'F3', midiNote: 53 },
  { url: `/audio/samples/instruments/${folder}/C4.wav`, note: 'C4', midiNote: 60 },
  { url: `/audio/samples/instruments/${folder}/F4.wav`, note: 'F4', midiNote: 65 },
  { url: `/audio/samples/instruments/${folder}/C5.wav`, note: 'C5', midiNote: 72 },
  { url: `/audio/samples/instruments/${folder}/F5.wav`, note: 'F5', midiNote: 77 },
  { url: `/audio/samples/instruments/${folder}/C6.wav`, note: 'C6', midiNote: 84 },
];

const SALAMANDER_PIANO_MULTISAMPLES = [
  { url: '/audio/samples/instruments/salamander-piano/A0.mp3', note: 'A0', midiNote: 21 },
  { url: '/audio/samples/instruments/salamander-piano/C1.mp3', note: 'C1', midiNote: 24 },
  { url: '/audio/samples/instruments/salamander-piano/Ds1.mp3', note: 'D#1', midiNote: 27 },
  { url: '/audio/samples/instruments/salamander-piano/Fs1.mp3', note: 'F#1', midiNote: 30 },
  { url: '/audio/samples/instruments/salamander-piano/A1.mp3', note: 'A1', midiNote: 33 },
  { url: '/audio/samples/instruments/salamander-piano/C2.mp3', note: 'C2', midiNote: 36 },
  { url: '/audio/samples/instruments/salamander-piano/Ds2.mp3', note: 'D#2', midiNote: 39 },
  { url: '/audio/samples/instruments/salamander-piano/Fs2.mp3', note: 'F#2', midiNote: 42 },
  { url: '/audio/samples/instruments/salamander-piano/A2.mp3', note: 'A2', midiNote: 45 },
  { url: '/audio/samples/instruments/salamander-piano/C3.mp3', note: 'C3', midiNote: 48 },
  { url: '/audio/samples/instruments/salamander-piano/Ds3.mp3', note: 'D#3', midiNote: 51 },
  { url: '/audio/samples/instruments/salamander-piano/Fs3.mp3', note: 'F#3', midiNote: 54 },
  { url: '/audio/samples/instruments/salamander-piano/A3.mp3', note: 'A3', midiNote: 57 },
  { url: '/audio/samples/instruments/salamander-piano/C4.mp3', note: 'C4', midiNote: 60 },
  { url: '/audio/samples/instruments/salamander-piano/Ds4.mp3', note: 'D#4', midiNote: 63 },
  { url: '/audio/samples/instruments/salamander-piano/Fs4.mp3', note: 'F#4', midiNote: 66 },
  { url: '/audio/samples/instruments/salamander-piano/A4.mp3', note: 'A4', midiNote: 69 },
  { url: '/audio/samples/instruments/salamander-piano/C5.mp3', note: 'C5', midiNote: 72 },
  { url: '/audio/samples/instruments/salamander-piano/Ds5.mp3', note: 'D#5', midiNote: 75 },
  { url: '/audio/samples/instruments/salamander-piano/Fs5.mp3', note: 'F#5', midiNote: 78 },
  { url: '/audio/samples/instruments/salamander-piano/A5.mp3', note: 'A5', midiNote: 81 },
  { url: '/audio/samples/instruments/salamander-piano/C6.mp3', note: 'C6', midiNote: 84 },
  { url: '/audio/samples/instruments/salamander-piano/Ds6.mp3', note: 'D#6', midiNote: 87 },
  { url: '/audio/samples/instruments/salamander-piano/Fs6.mp3', note: 'F#6', midiNote: 90 },
  { url: '/audio/samples/instruments/salamander-piano/A6.mp3', note: 'A6', midiNote: 93 },
  { url: '/audio/samples/instruments/salamander-piano/C7.mp3', note: 'C7', midiNote: 96 },
  { url: '/audio/samples/instruments/salamander-piano/Ds7.mp3', note: 'D#7', midiNote: 99 },
  { url: '/audio/samples/instruments/salamander-piano/Fs7.mp3', note: 'F#7', midiNote: 102 },
  { url: '/audio/samples/instruments/salamander-piano/A7.mp3', note: 'A7', midiNote: 105 },
  { url: '/audio/samples/instruments/salamander-piano/C8.mp3', note: 'C8', midiNote: 108 },
];

/** The recording keeps its own shape; only letting go of the key fades it, in a straight line. */
const ringOut = (release) => ({ envelopeEnabled: true, attack: 0, decay: 0, sustain: 100, release });
/**
 * The same, dying away as a damped string or a room does: fast, then slower. `release` is how long until it is gone;
 * 2.7 times a straight fade is 20 dB down at the same moment, so the note keeps its length and loses its hard end.
 * Projects carry their own release: those from before 26 December 2026 keep the straight one.
 */
const dieAway = (release) => ({ ...ringOut(release), releaseShape: 'natural' });

export const MULTI_SAMPLER_PRESETS = {
  acoustic: {
    name: 'Acoustic',
    presets: [
      {
        id: 'concert-grand-piano',
        name: 'Grand Piano',
        color: '#f59e0b',
        // Yamaha C5 Salamander Grand Piano (CC-BY 3.0) — 30 matched samples every minor 3rd (A0-C8)
        multiSamples: SALAMANDER_PIANO_MULTISAMPLES,
        envelopeEnabled: true,
        attack: 2,
        decay: 0,
        sustain: 100,
        release: 1400,
        releaseShape: 'natural',
      },
      { id: 'rhodes-mk1', name: 'Rhodes Mk I', color: '#a855f7', multiSamples: STUDIO_RECORDINGS['rhodes-mk1'], ...dieAway(800) },
      { id: 'spanish-guitar', name: 'Spanish Guitar', color: '#10b981', multiSamples: STUDIO_RECORDINGS['spanish-guitar'], ...dieAway(700) },
      { id: 'electric-guitar', name: 'Electric Guitar', added: '2026-12-26', color: '#f97316', multiSamples: STUDIO_RECORDINGS['electric-guitar'], ...dieAway(600) },
      { id: 'driven-guitar', name: 'Distorted Guitar', added: '2027-01-01', color: '#ef4444', multiSamples: STUDIO_RECORDINGS['driven-guitar'], ...dieAway(430), vibrato: 16, legato: true }, // one note at a time held still sounds like an organ; chords are left alone
      // The Distorted Guitar of before: it held a note as still as an organ. No longer offered, but what was saved with it sounds as it did
      { id: 'distorted-guitar', name: 'Distorted Guitar', color: '#ef4444', multiSamples: STUDIO_RECORDINGS['distorted-guitar'], ...dieAway(430), retired: true },
      { id: 'upright-bass', name: 'Upright Bass', color: '#84cc16', multiSamples: STUDIO_RECORDINGS['upright-bass'], ...dieAway(480) },
      { id: 'finger-bass', name: 'Finger Bass', added: '2026-12-26', color: '#eab308', multiSamples: STUDIO_RECORDINGS['finger-bass'], ...dieAway(420) },
      { id: 'wurlitzer', name: 'Wurlitzer', added: '2026-12-26', color: '#fb7185', multiSamples: STUDIO_RECORDINGS.wurlitzer, ...dieAway(500) },
      { id: 'choir-ah', name: 'Choir Ah', added: '2026-12-26', color: '#8b5cf6', multiSamples: STUDIO_RECORDINGS['choir-ah'], ...dieAway(900) },
      { id: 'choir-oh', name: 'Choir Oh', added: '2026-12-26', color: '#6366f1', multiSamples: STUDIO_RECORDINGS['choir-oh'], ...dieAway(1200) },
      { id: 'vocal-chop', name: 'Vocal Chop', added: '2026-12-29', color: '#e879f9', multiSamples: STUDIO_RECORDINGS['vocal-chop'], ...dieAway(520) },
      { id: 'flute', name: 'Flute', added: '2026-12-26', color: '#7dd3fc', multiSamples: STUDIO_RECORDINGS.flute, ...dieAway(560) },
      { id: 'alto-flute', name: 'Alto Flute', added: '2026-12-26', color: '#0f766e', multiSamples: STUDIO_RECORDINGS['alto-flute'], ...dieAway(620) },
      { id: 'vibraphone', name: 'Vibraphone', color: '#06b6d4', multiSamples: STUDIO_RECORDINGS.vibraphone, ...dieAway(1350) },
      { id: 'cello', name: 'Cello', added: '2026-12-26', color: '#b45309', multiSamples: STUDIO_RECORDINGS.cello, ...dieAway(650) },
      { id: 'spiccato-strings', name: 'Spiccato Strings', added: '2026-12-29', color: '#dc2626', multiSamples: STUDIO_RECORDINGS['spiccato-strings'], ...dieAway(420) },
      // Six players, each recorded alone; the Studio Strings are made by a synth
      { id: 'chamber-strings', name: 'Chamber Strings', added: '2027-01-01', color: '#be123c', multiSamples: STUDIO_RECORDINGS['chamber-strings'], ...dieAway(1100) },
      { id: 'studio-strings', name: 'Studio Strings', color: '#ec4899', multiSamples: STUDIO_RECORDINGS['strings-studio'], ...ringOut(650) },
      // In front of a layered sound only: by themselves they are not yet as good as the others
      { id: 'harp', name: 'Harp', added: '2026-12-31', color: '#a3e635', multiSamples: STUDIO_RECORDINGS.harp, ...dieAway(2200), layeredOnly: true },
      { id: 'marimba', name: 'Marimba', added: '2026-12-31', color: '#ea580c', multiSamples: STUDIO_RECORDINGS.marimba, ...dieAway(900), layeredOnly: true },
      // The first generation, nine short recordings each. No longer offered: in blind turns far behind the Rhodes, the Spanish
      // Guitar and the Chamber Strings. What was saved with them sounds as it did
      {
        id: 'velvet-rhodes-mk1',
        name: 'Velvet Keys',
        color: '#a855f7',
        multiSamples: makeNineKeyMap('rhodes'),
        retired: true,
      },
      {
        id: 'acoustic-nylon-guitar',
        name: 'Nylon Guitar',
        color: '#10b981',
        multiSamples: makeNineKeyMap('nylon'),
        retired: true,
      },
      {
        id: 'cinematic-ensemble-strings',
        name: 'Cinema Strings',
        color: '#3b82f6',
        multiSamples: makeNineKeyMap('strings'),
        retired: true,
      },
    ],
  },
};

// =========================================================================
// ⚡ DAWG NOVA (FLAGSHIP WAVETABLE + FM + STEREO FX WORKSTATION)
// =========================================================================
// `retired`: came last when every sound was heard blind, or sounds like another one, and there is a better one of its kind. No longer offered, but what
// was saved with it plays on, and its window still names it.
export const ZENITH_SYNTH_PRESETS = {
  keys: {
    name: 'Keys & Bells',
    presets: [
      { id: 'nova-crystal-fm-keys', name: 'Crystal Keys', presetName: 'Crystal FM Keys', color: '#38bdf8', retired: true },
      { id: 'nova-midnight-rhodes', name: 'Midnight Keys', presetName: 'Midnight Rhodes', color: '#a855f7', retired: true },
      { id: 'nova-felt-lofi-piano', name: 'Felt Piano', presetName: 'Felt Lo-Fi Piano', color: '#f59e0b' },
      { id: 'nova-gospel-b3-organ', name: 'Gospel Organ', presetName: 'Gospel B3 Organ', color: '#f97316' },
      { id: 'nova-nexus-glass-bell', name: 'Glass Bell', presetName: 'Nexus Glass Bell', color: '#22d3ee' },
      { id: 'nova-afro-kalimba', name: 'Kalimba', presetName: 'Afro Kalimba', color: '#14b8a6', retired: true },
      { id: 'nova-shifting-keys', name: 'Shifting Keys', presetName: 'Shifting Keys', color: '#facc15', retired: true },
      { id: 'nova-velvet-reed-keys', name: 'Velvet Reed', presetName: 'Velvet Reed Keys', color: '#38bdf8', retired: true },
      { id: 'nova-neon-poly-keys', name: 'Neon Poly', presetName: 'Neon Poly Keys', color: '#0ea5e9' },
      { id: 'nova-dusty-cassette-keys', name: 'Cassette Keys', presetName: 'Dusty Cassette Keys', color: '#67e8f9' },
      { id: 'nova-glitch-candy-keys', name: 'Glitch Candy', presetName: 'Glitch Candy Keys', color: '#7dd3fc' },
      { id: 'nova-ping-pulse-keys', name: 'Ping Pulse', presetName: 'Ping Pulse Keys', color: '#22d3ee', retired: true },
      { id: 'nova-telephone-keys', name: 'Telephone', presetName: 'Telephone Keys', color: '#f59e0b', retired: true },
      { id: 'nova-hushed-hour-piano', name: 'Hushed Piano', presetName: 'Hushed Hour Piano', added: '2027-01-01', color: '#b8a48c' },
      { id: 'nova-ink-and-wood-piano', name: 'Ink Piano', presetName: 'Ink And Wood Piano', added: '2027-01-01', color: '#8a7f98' },
      { id: 'nova-lantern-keys', name: 'Lantern Keys', presetName: 'Lantern Keys', added: '2027-01-01', color: '#e9b44c' },
      { id: 'nova-moth-wing-keys', name: 'Moth Keys', presetName: 'Moth Wing Keys', added: '2027-01-01', color: '#c9b8a8' },
      { id: 'nova-glasshouse-vibraphone', name: 'Glass Vibes', presetName: 'Glasshouse Vibraphone', added: '2027-01-01', color: '#7fd1c7' },
      { id: 'nova-candle-row-bells', name: 'Candle Bells', presetName: 'Candle Row Bells', added: '2027-01-01', color: '#f0c987' },
    ],
  },
  pluck: {
    name: 'Plucks & Arps',
    presets: [
      { id: 'nova-skyline-trance-pluck', name: 'Skyline Pluck', presetName: 'Skyline Trance Pluck', color: '#ec4899' },
      { id: 'nova-harp-arpeggio', name: 'Harp', presetName: 'Harp Arpeggio', color: '#818cf8' },
      { id: 'nova-cyber-marimba', name: 'Neon Marimba', presetName: 'Cyber Marimba', color: '#06b6d4' },
      { id: 'nova-muted-guitar-pluck', name: 'Muted Guitar', presetName: 'Muted Guitar Pluck', color: '#10b981' },
      { id: 'nova-lagos-sunset-pluck', name: 'Lagos Pluck', presetName: 'Lagos Sunset Pluck', color: '#10b981' },
      { id: 'nova-midnight-drill-bell', name: 'Drill Bell', presetName: 'Midnight Drill Bell', color: '#14b8a6' },
      { id: 'nova-satin-arp-pluck', name: 'Satin Pluck', presetName: 'Satin Arp Pluck', color: '#34d399' },
      { id: 'nova-hyper-bubble-pluck', name: 'Hyper Pluck', presetName: 'Hyper Bubble Pluck', color: '#2dd4bf' },
      { id: 'nova-paper-harp', name: 'Paper Harp', presetName: 'Paper Harp', color: '#a7f3d0', retired: true },
      { id: 'nova-still-water-harp', name: 'Still Harp', presetName: 'Still Water Harp', added: '2027-01-01', color: '#7aa7d9' },
      { id: 'nova-slow-rain-marimba', name: 'Rain Marimba', presetName: 'Slow Rain Marimba', added: '2027-01-01', color: '#5f9ea8' },
      { id: 'nova-moss-and-bark-mallet', name: 'Moss Mallet', presetName: 'Moss And Bark Mallet', added: '2027-01-01', color: '#7d9a5b' },
      { id: 'nova-cedar-step-mallet', name: 'Cedar Mallet', presetName: 'Cedar Step Mallet', added: '2027-01-01', color: '#b0784f' },
      { id: 'nova-river-thumb-kalimba', name: 'Thumb Kalimba', presetName: 'River Thumb Kalimba', added: '2027-01-02', color: '#4f9d8f' },
      { id: 'nova-soft-wood-kalimba', name: 'Soft Kalimba', presetName: 'Soft Wood Kalimba', added: '2027-01-02', color: '#c08a5a' },
    ],
  },
  lead: {
    name: 'Leads',
    presets: [
      { id: 'nova-stadium-supersaw', name: 'Stadium Saw', presetName: 'Stadium Supersaw', color: '#f43f5e' },
      { id: 'nova-anthem-trance-lead', name: 'Anthem Lead', presetName: 'Anthem Trance Lead', color: '#fb7185', retired: true },
      { id: 'nova-west-coast-glide', name: 'West Coast Lead', presetName: 'West Coast Glide', color: '#c084fc' },
      { id: 'nova-jupiter-brass-lead', name: 'Gold Brass', presetName: 'Jupiter Brass Lead', color: '#f59e0b', retired: true },
      { id: 'nova-prophet-analog-lead', name: 'Analog Lead', presetName: 'Prophet Analog Lead', color: '#fb923c' },
      { id: 'nova-tb303-acid', name: 'Acid Lead', presetName: 'TB-303 Acid', color: '#ef4444' },
      { id: 'nova-outrun-sync-lead', name: 'Outrun Lead', presetName: 'Outrun Sync Lead', color: '#f59e0b' },
      { id: 'nova-silk-flute-lead', name: 'Silk Flute', presetName: 'Silk Flute Lead', color: '#fb7185' },
      { id: 'nova-pixel-glitch-lead', name: 'Pixel Glitch', presetName: 'Pixel Glitch Lead', color: '#ec4899' },
      { id: 'nova-amber-bow-lead', name: 'Amber Bow', presetName: 'Amber Bow Lead', color: '#f97316' },
      { id: 'nova-stutter-lead', name: 'Stutter Lead', presetName: 'Stutter Lead', color: '#f472b6', retired: true },
      { id: 'nova-vowel-band-lead', name: 'Vowel Lead', presetName: 'Vowel Band Lead', color: '#e879f9' },
      { id: 'nova-pressure-brass', name: 'Pressure Brass', presetName: 'Pressure Brass', color: '#fbbf24' },
      { id: 'nova-breath-reed-lead', name: 'Breath Reed', presetName: 'Breath Reed Lead', color: '#fdba74' },
      { id: 'nova-night-tine-lead', name: 'Tine Lead', presetName: 'Night Tine Lead', added: '2027-01-01', color: '#d9a441' },
      { id: 'nova-breath-square-lead', name: 'Breath Lead', presetName: 'Breath Square Lead', added: '2027-01-01', color: '#8fb7e0' },
      { id: 'nova-far-choir-lead', name: 'Choir Lead', presetName: 'Far Choir Lead', added: '2027-01-01', color: '#b79ad6' },
      { id: 'nova-canyon-wire-lead', name: 'Canyon Lead', presetName: 'Canyon Wire Lead', added: '2027-01-01', color: '#cf7a52' },
      { id: 'nova-soft-moon-lead', name: 'Moon Lead', presetName: 'Soft Moon Lead', added: '2027-01-01', color: '#a9b4c9' },
      { id: 'nova-dusk-keys-lead', name: 'Dusk Lead', presetName: 'Dusk Keys Lead', added: '2027-01-01', color: '#c98aa0' },
    ],
  },
  pad: {
    name: 'Pads & Choirs',
    presets: [
      { id: 'nova-angelic-choir-pad', name: 'Angelic Choir', presetName: 'Angelic Choir Pad', color: '#8b5cf6' },
      { id: 'nova-juno-dream-pad', name: 'Dream Pad', presetName: 'Juno Dream Pad', color: '#6366f1' },
      { id: 'nova-lush-horizon-strings', name: 'Horizon Strings', presetName: 'Lush Horizon Strings', color: '#3b82f6' },
      { id: 'nova-dark-noir-atmos', name: 'Noir Pad', presetName: 'Dark Noir Atmos', color: '#64748b' },
      { id: 'nova-ethereal-glass-pad', name: 'Glass Pad', presetName: 'Ethereal Glass Pad', color: '#0ea5e9' },
      { id: 'nova-glass-tide', name: 'Glass Tide', presetName: 'Glass Tide', color: '#2dd4bf' },
      { id: 'nova-solar-drift-pad', name: 'Solar Drift', presetName: 'Solar Drift Pad', color: '#8b5cf6' },
      { id: 'nova-obsidian-tension-pad', name: 'Obsidian Pad', presetName: 'Obsidian Tension Pad', color: '#6366f1' },
      { id: 'nova-pulse-horizon-pad', name: 'Pulse Horizon', presetName: 'Pulse Horizon Pad', color: '#818cf8' },
      { id: 'nova-prism-vocal-cloud', name: 'Prism Cloud', presetName: 'Prism Vocal Cloud', color: '#c084fc' },
      { id: 'nova-trance-gate-pad', name: 'Gate Pad', presetName: 'Trance Gate Pad', color: '#a78bfa' },
      { id: 'nova-sidechain-pump-pad', name: 'Pump Pad', presetName: 'Sidechain Pump Pad', color: '#60a5fa' },
      { id: 'nova-airline-pad', name: 'Airline Pad', presetName: 'Airline Pad', color: '#bae6fd' },
      { id: 'nova-phantom-notch-pad', name: 'Phantom Notch', presetName: 'Phantom Notch Pad', color: '#94a3b8' },
      { id: 'nova-rising-choir', name: 'Rising Choir', presetName: 'Rising Choir', color: '#d8b4fe' },
    ],
  },
  bass: {
    name: 'Bass & 808',
    presets: [
      { id: 'nova-spinz-808-sub', name: 'Sub 808', presetName: 'Spinz 808 Sub', color: '#ef4444' },
      { id: 'nova-dark-neuro-reese', name: 'Reese Bass', presetName: 'Dark Neuro Reese', color: '#9333ea' },
      { id: 'nova-talking-bass', name: 'Talking Bass', presetName: 'Talking Bass', color: '#f97316' },
      { id: 'nova-future-house-donk', name: 'Donk Bass', presetName: 'Future House Donk', color: '#ec4899' },
      { id: 'nova-moog-punch-bass', name: 'Punch Bass', presetName: 'Moog Punch Bass', color: '#f97316', retired: true },
      { id: 'nova-amapiano-log-drum', name: 'Amapiano Log', presetName: 'Amapiano Log Drum', color: '#ef4444' },
      { id: 'nova-chrome-arp-bass', name: 'Chrome Bass', presetName: 'Chrome Arp Bass', color: '#f97316', retired: true },
      { id: 'nova-garage-organ-bass', name: 'Garage Bass', presetName: 'Garage Organ Bass', color: '#e11d48' },
      { id: 'nova-drill-glide-bass', name: 'Drill Glide', presetName: 'Drill Glide Bass', color: '#dc2626' },
      { id: 'nova-half-time-wobble', name: 'Wobble', presetName: 'Half Time Wobble', color: '#84cc16' },
      { id: 'nova-sixteenth-pulse-bass', name: 'Pulse Bass', presetName: 'Sixteenth Pulse Bass', color: '#f43f5e' },
      { id: 'nova-deep-wood-bass', name: 'Wood Bass', presetName: 'Deep Wood Bass', added: '2027-01-02', color: '#a9744f' },
      { id: 'nova-night-saw-bass', name: 'Saw Bass', presetName: 'Night Saw Bass', added: '2027-01-02', color: '#5f6fb3' },
      { id: 'nova-round-pulse-bass', name: 'Round Bass', presetName: 'Round Pulse Bass', added: '2027-01-02', color: '#4fa3a0' },
      { id: 'nova-silk-thread-bass', name: 'Silk Bass', presetName: 'Silk Thread Bass', added: '2027-01-02', color: '#c7a0bd' },
    ],
  },
  fx: {
    name: 'FX',
    presets: [
      { id: 'nova-cinematic-impact', name: 'Impact', presetName: 'Cinematic Impact', color: '#4f46e5' },
      { id: 'nova-noise-riser', name: 'Riser', presetName: 'Noise Riser', color: '#818cf8' },
      { id: 'nova-downlifter', name: 'Downlifter', presetName: 'Downlifter', color: '#6366f1' },
      { id: 'nova-sub-drop', name: 'Sub Drop', presetName: 'Sub Drop', color: '#ef4444' },
      { id: 'nova-siren-sweep', name: 'Siren', presetName: 'Siren Sweep', color: '#facc15' },
      { id: 'nova-laser-zap', name: 'Laser Zap', presetName: 'Laser Zap', color: '#22d3ee' },
      { id: 'nova-reverse-swell', name: 'Reverse Swell', presetName: 'Reverse Swell', color: '#c084fc' },
    ],
  },
};

// =========================================================================
// 🎛️ DAWG VOLT (CLASSIC ANALOG MONO / POLY SYNTH — CURATED ESSENTIALS)
// =========================================================================
export const VA_SYNTH_PRESETS = {
  keys: {
    name: 'Keys',
    presets: [
      { id: 'volt-velvet-epiano', name: 'Soft Keys', presetName: 'E. Piano', color: '#c084fc' },
      { id: 'volt-vintage-organ', name: 'Vintage Organ', presetName: 'Organ', color: '#fb923c' },
    ],
  },
  pluck: {
    name: 'Pluck',
    presets: [
      { id: 'volt-analog-pluck', name: 'Analog Pluck', presetName: 'Pluck', color: '#f472b6' },
    ],
  },
  lead: {
    name: 'Lead',
    presets: [
      { id: 'volt-prophet-lead', name: 'Classic Lead', presetName: 'Classic Lead', color: '#fb7185' },
      { id: 'volt-tb303-acid', name: 'Acid Lead', presetName: 'Acid Lead', color: '#ef4444' },
    ],
  },
  pad: {
    name: 'Pad',
    presets: [
      { id: 'volt-juno-warm-pad', name: 'Warm Pad', presetName: 'Warm Pad', color: '#818cf8' },
      { id: 'volt-analog-strings', name: 'Analog Strings', presetName: 'Strings', color: '#60a5fa' },
    ],
  },
  bass: {
    name: 'Bass',
    presets: [
      { id: 'volt-moog-sub-bass', name: 'Sub Bass', presetName: 'Sub Bass', color: '#38bdf8' },
      { id: 'volt-808-analog', name: 'Analog 808', presetName: '808 Bass', color: '#a855f7' },
      { id: 'volt-reese-drive', name: 'Reese Bass', presetName: 'Reese Bass', color: '#c026d3' },
    ],
  },
};

/**
 * Helper to create instrument from preset
 */
export function createInstrumentFromPreset(category, preset, options = {}) {
  const { mixerTrackId = null, customName = null } = options;

  const baseInstrument = {
    id: preset.id || `${category}_${Date.now()}`,
    name: customName || preset.name,
    color: preset.color || '#888888',
  };

  if (mixerTrackId) {
    baseInstrument.mixerTrackId = mixerTrackId;
  }

  switch (category) {
    case INSTRUMENT_CATEGORIES.SAMPLER:
      return {
        ...baseInstrument,
        type: INSTRUMENT_TYPES.SAMPLE,
        url: preset.url,
        baseNote: preset.baseNote || 60,
      };

    case INSTRUMENT_CATEGORIES.MULTI_SAMPLER:
      return {
        ...baseInstrument,
        type: INSTRUMENT_TYPES.SAMPLE,
        multiSamples: preset.multiSamples,
        ...(preset.envelopeEnabled !== undefined ? { envelopeEnabled: preset.envelopeEnabled } : {}),
        ...(preset.attack !== undefined ? { attack: preset.attack } : {}),
        ...(preset.decay !== undefined ? { decay: preset.decay } : {}),
        ...(preset.sustain !== undefined ? { sustain: preset.sustain } : {}),
        ...(preset.release !== undefined ? { release: preset.release } : {}),
        ...(preset.releaseShape ? { releaseShape: preset.releaseShape } : {}),
        ...(preset.vibrato !== undefined ? { vibrato: preset.vibrato, legato: preset.legato } : {}),
      };

    case INSTRUMENT_CATEGORIES.VA_SYNTH:
      return {
        ...baseInstrument,
        type: INSTRUMENT_TYPES.VASYNTH,
        presetName: preset.presetName,
      };

    case INSTRUMENT_CATEGORIES.ZENITH_SYNTH:
      return {
        ...baseInstrument,
        type: INSTRUMENT_TYPES.ZENITH,
        presetName: preset.presetName,
      };

    case INSTRUMENT_CATEGORIES.AI_INSTRUMENT:
      throw new Error('AI instruments must be created via AI Instrument Panel');

    default:
      throw new Error(`Unknown category: ${category}`);
  }
}

/**
 * Get all presets for a category
 */
export function getPresetsForCategory(category) {
  switch (category) {
    case INSTRUMENT_CATEGORIES.SAMPLER:
      return SAMPLER_PRESETS;
    case INSTRUMENT_CATEGORIES.MULTI_SAMPLER:
      return MULTI_SAMPLER_PRESETS;
    case INSTRUMENT_CATEGORIES.VA_SYNTH:
      return VA_SYNTH_PRESETS;
    case INSTRUMENT_CATEGORIES.ZENITH_SYNTH:
      return ZENITH_SYNTH_PRESETS;
    case INSTRUMENT_CATEGORIES.AI_INSTRUMENT:
      return {};
    default:
      return {};
  }
}

export const AI_INSTRUMENT_PRESETS = {
  quickStart: {
    name: 'Quick Start',
    presets: [],
  },
};
