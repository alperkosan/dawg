/**
 * MultiSampleInstrument - Multi-sampled instrument with intelligent sample selection
 *
 * Features:
 * - Automatically selects nearest sample for each note
 * - Minimal pitch shifting (better sound quality)
 * - Voice pooling with intelligent voice stealing
 * - Polyphony limiting for CPU efficiency
 * - ✅ Velocity layers support (implemented)
 * - ✅ Round-robin support (implemented)
 *
 * Example: Piano with samples at C1, C2, C3, C4, C5, C6, C7, C8
 * - Playing C#4 (61) -> Uses C4 sample, pitch shifted +1 semitone
 * - Playing G4 (67) -> Uses C5 sample, pitch shifted -5 semitones
 */

import { mixInput, releaseMixInput } from '../../offlineMix.js';
import { roundToSample } from '@/lib/core/utils/SampleAccurateTime.js';
import { recordingCorrection } from '@/config/recordingCorrections.js';
import { BaseInstrument } from '../base/BaseInstrument.js';
import { VoicePool } from '../base/VoicePool.js';
import { SampleVoice } from './SampleVoice.js';
import { TimeStretcher } from '../../dsp/TimeStretcher.js';
import { clampValue, createDefaultSampleChopPattern } from './sampleChopUtils.js';
import { VelocityCurve, VelocityCurveType } from './VelocityCurve.js';
import { SympatheticResonance } from './SympatheticResonance.js';
import { chokeOthers, forgetHits } from '../base/chokeGroups.js';
import { SampleLoader } from '../loaders/SampleLoader.js';
import { FULL_DECAY, padAt, padPitch } from './pads.js';
import { LeadHand } from './leadHand.js';
import { channelOfPad } from '../../padRoutes.js';

const CHOKE_FADE = 0.03; // a closing hi-hat is quick, but not a click
const STOP_FADE = 0.05;

const sameFiles = (a, b) => a.length === b.length && a.every(({ url }, i) => url === b[i].url);

export class MultiSampleInstrument extends BaseInstrument {
    constructor(instrumentData, audioContext, sampleBuffers) {
        super(instrumentData, audioContext);

        // Multi-sample configuration
        this.multiSamples = instrumentData.multiSamples || [];
        this.sampleBuffers = sampleBuffers; // Map<url, AudioBuffer>

        // Sample mapping
        this.sampleMap = null; // midiNote -> { buffer, baseNote, pitchShift }

        this.roundRobinCounters = new Map(); // key and layer -> hits so far

        // Playback settings
        this.ownPolyphony = instrumentData.pads ? 32 : 16; // a whole kit rings at once
        this.maxPolyphony = this.ownPolyphony;

        this.hand = new LeadHand(); // for channels with vibrato or legato

        // What the pads played, and will play: [{ note, time, velocity }]
        this.hits = [];

        // ✅ NEW: Voice pooling for CPU efficiency and voice stealing
        this.voicePool = null;

        // ✅ TIME STRETCH: Time stretcher for pitch-shifted buffers
        this.timeStretcher = null;
        this.timeStretchEnabled = instrumentData.timeStretchEnabled !== undefined
            ? instrumentData.timeStretchEnabled
            : false; // Default: disabled (use playbackRate)

        // ✅ VELOCITY CURVE: Velocity response curve
        this.velocityCurveType = instrumentData.velocityCurveType || VelocityCurveType.LINEAR;
        this.velocityCurveOptions = instrumentData.velocityCurveOptions || {};

        // ✅ SYMPATHETIC RESONANCE: Piano string resonance simulation (opt-in to avoid spawning
        // 6-8 extra BufferSource+Filter+Gain voices per note on guitars/plucks)
        this.sympatheticResonance = null;
        this.sympatheticResonanceEnabled = instrumentData.sympatheticResonanceEnabled === true;
        this.sympatheticResonanceGain = instrumentData.sympatheticResonanceGain !== undefined
            ? instrumentData.sympatheticResonanceGain
            : 0.08; // Default: subtle

        // Master output
        this.masterGain = null;

        // Sample chop pattern (repurposed timeline)
        this.sampleChop = instrumentData.sampleChop
            ? JSON.parse(JSON.stringify(instrumentData.sampleChop))
            : createDefaultSampleChopPattern();
        this.data.sampleChop = this.sampleChop;
        this.sampleChopMode = instrumentData.sampleChopMode || 'chop';
        this.data.sampleChopMode = this.sampleChopMode;
        this._chopTimer = null;
        this._chopStartTime = 0;
        this._chopSecondsPerStep = 0;
        this._activeChopSliceId = null;
        this._chopLoopIteration = 0;
        this._lastChopStep = -1;
        this._currentChopSource = null;
        this._currentChopGain = null;
        this._sampleChopMidiNote = 119; // Dedicated internal note number for slice playback
        this._sampleChopReleaseTimeout = null;
    }

    _plug(voice) {
        voice.mixInput = mixInput(this.masterGain);
        voice.output.connect(voice.mixInput);
    }

    /**
     * Offline rendering: let go of voices that are silent before `time`. Every note has a voice of its own there,
     * and kept until the end all of them would be processed for the whole song.
     */
    disposeFinishedVoices(time) {
        this.voicePool?.disposeFinished(time, (voice) => releaseMixInput(this.masterGain, voice.mixInput));
        this.hits = this.hits?.filter((hit) => hit.time > time - 1);
    }

    /**
     * Initialize and build sample map
     */
    async initialize() {
        try {
            // Create master gain
            this.masterGain = this.audioContext.createGain();
            this.masterGain.gain.setValueAtTime(this._level(), this.audioContext.currentTime);
            // Tone: darkens everything the instrument plays, notes that already sound included
            this.toneFilter = this.audioContext.createBiquadFilter();
            this.toneFilter.type = 'lowpass';
            this.toneFilter.Q.value = -3; // in dB: flat up to the cutoff, no bump
            this.toneFilter.frequency.value = this._toneHz();
            this.masterGain.connect(this.toneFilter);
            this.output = this.toneFilter;

            // ✅ TIME STRETCH: Initialize time stretcher if enabled
            if (this.timeStretchEnabled) {
                this.timeStretcher = new TimeStretcher(this.audioContext);
                console.log(`🎚️ Time stretching enabled for ${this.name}`);
            }

            // ✅ NEW: Create voice pool with pre-allocated voices
            this.voicePool = new VoicePool(
                this.audioContext,
                SampleVoice,
                this.maxPolyphony
            );

            // Initialize all voices (pass timeStretcher if enabled)
            this.voicePool.voices.forEach(voice => {
                voice.initialize();
                // ✅ TIME STRETCH: Inject time stretcher into voice
                if (this.timeStretchEnabled && this.timeStretcher) {
                    voice.timeStretcher = this.timeStretcher;
                    voice.timeStretchEnabled = true;
                }
            });

            // Connect all voices to master
            this.voicePool.voices.forEach(voice => {
                this._plug(voice);
            });

            // Wire dynamically expanded offline voices to masterGain as well
            this.voicePool.onVoiceCreated = (voice) => {
                if (this.timeStretchEnabled && this.timeStretcher) {
                    voice.timeStretcher = this.timeStretcher;
                    voice.timeStretchEnabled = true;
                }
                this._plug(voice);
            };

            // Build sample map
            this.sampleMap = this._buildSampleMap();

            // ✅ SYMPATHETIC RESONANCE: Initialize resonance system
            if (this.sympatheticResonanceEnabled) {
                this.sympatheticResonance = new SympatheticResonance(this.audioContext, this);
                this.sympatheticResonance.updateSettings({ gain: this.sympatheticResonanceGain });
                console.log(`  Sympathetic resonance initialized for ${this.name} (gain: ${this.sympatheticResonanceGain})`);
            }

            this._isInitialized = true;

            console.log(`🎹 MultiSample initialized: ${this.name} (${this.multiSamples.length} samples, ${this.maxPolyphony} voices)`);

        } catch (error) {
            console.error(`❌ MultiSample init failed: ${this.name}:`, error);
            throw error;
        }
    }

    /**
     * One drum of the kit by itself, for who listens to it alone (a Dalgakıran to its kick): the same voices, once more,
     * with the same level, tone and automation as on their way to the mixer.
     */
    apart(note) {
        const own = this.data.pads?.some((pad) => pad.note === note);
        if (!own || !this.masterGain) return null;
        this.alone ||= new Map(); // note of the pad -> { gain, tone, stage }
        if (!this.alone.has(note)) this.alone.set(note, this._wayOut());
        const { tone, stage } = this.alone.get(note);
        return stage?.output || tone;
    }

    /** Another way out of the instrument, like the one it has: its level, its tone and its automation. */
    _wayOut() {
        const gain = this.audioContext.createGain(), tone = this.audioContext.createBiquadFilter(), now = this.audioContext.currentTime;
        gain.gain.setValueAtTime(this.masterGain.gain.value, now);
        tone.type = 'lowpass';
        tone.Q.value = -3;
        tone.frequency.setValueAtTime(this.toneFilter.frequency.value, now);
        gain.connect(tone);
        const stage = this.automation?.echo() || null;
        if (stage) tone.connect(stage.input);
        return { gain, tone, stage };
    }

    /** Every way out there is, to turn them together. */
    get _waysOut() {
        return [{ gain: this.masterGain, tone: this.toneFilter }, ...(this.alone?.values() || []), ...(this.ways?.values() || [])];
    }

    /** What the pads with this mixer channel of their own play (see padRoutes.js). From now on it is missing in `output`. */
    wayTo(channel) {
        if (!this.masterGain) return null;
        this.ways ||= new Map();
        if (!this.ways.has(channel)) this.ways.set(channel, this._wayOut());
        const { tone, stage } = this.ways.get(channel);
        return stage?.output || tone;
    }

    /** The channel is gone, or no pad plays there any more: what still rings there ends where the kit plays. */
    closeWay(channel) {
        const way = this.ways?.get(channel);
        if (!way) return;
        this.ways.delete(channel);
        this.voicePool?.voices.forEach((voice) => { if (voice.way === way.gain) this._send(voice, null); });
        way.gain.disconnect();
        way.tone.disconnect();
        if (way.stage) this.automation?.dropEcho(way.stage);
    }

    /** Puts a voice on the way its pad goes. */
    _send(voice, pad) {
        const to = (pad && this.ways?.get(channelOfPad(this.data.pads, pad))?.gain) || this.masterGain, from = voice.way || this.masterGain;
        if (from === to) return;
        voice.gainNode.disconnect(from);
        voice.gainNode.connect(to);
        voice.way = to;
    }

    /** A voice plays another pad now: it leaves the way out of the one before. */
    _lead(voice, pad) {
        const to = this.alone?.get(pad?.note)?.gain;
        if (voice.apart === to) return;
        if (voice.apart) voice.gainNode.disconnect(voice.apart);
        if (to) voice.gainNode.connect(to);
        voice.apart = to;
    }

    /** The studio's limit counts, but never below what the instrument was made with. */
    setMaxPolyphony(maxVoices) {
        super.setMaxPolyphony(Math.max(this.ownPolyphony, Number(maxVoices) || 0));
        this.voicePool?.setMaxVoices(this.maxPolyphony);
    }

    /** A muted instrument stays silent whatever its Volume says. */
    _level() {
        return this.isMuted ? 0 : 0.8 * (this.data.gain ?? 1);
    }

    setMute(isMuted) {
        this.isMuted = Boolean(isMuted);
        for (const { gain } of this._waysOut) gain?.gain.setTargetAtTime(this._level(), this.audioContext.currentTime, 0.005);
    }

    /** Fully open lets everything through, up to the limit of this sample rate. */
    _toneHz() {
        const top = this.audioContext.sampleRate / 2;
        const cutoff = this.data.filterCutoff ?? 20000;
        return cutoff >= 19900 ? top : Math.min(top, Math.max(20, cutoff));
    }

    /**
     * What every key plays: one entry per key, or one per key and velocity when soft and
     * hard playing have recordings of their own. An entry carries every take of its layer.
     * A recording that could not be loaded leaves its keys to the nearest one that was.
     * @private
     */
    _buildSampleMap() {
        const map = new Map();
        const all = this.multiSamples.filter(s => this.sampleBuffers.get(s.url)).sort((a, b) => a.midiNote - b.midiNote);
        const layered = all.some(s => s.velocityRange);

        for (let midiNote = 0; midiNote <= 127; midiNote++) {
            // On a kit a key plays its own drum or nothing, never the drum next to it
            const pad = padAt(this.data.pads, midiNote);
            const samples = this.data.pads ? all.filter(s => s.midiNote === pad?.note) : all;
            if (!layered) {
                const entry = this._mapTakes(samples, midiNote);
                if (entry) map.set(midiNote, entry);
                continue;
            }
            const byVelocity = new Map();
            for (let velocity = 0; velocity <= 127; velocity++) {
                const layer = samples.filter(({ velocityRange: r }) => !r || (velocity >= (r.min ?? 0) && velocity <= (r.max ?? 127)));
                const entry = this._mapTakes(layer.length ? layer : samples, midiNote);
                if (entry) byVelocity.set(velocity, entry);
            }
            if (byVelocity.size) map.set(midiNote, byVelocity);
        }

        return map;
    }

    /** The recordings of the nearest recorded key; its numbered takes follow each other. */
    _mapTakes(samples, midiNote) {
        // High up a lead is played on a thicker string: the thin one has hardly any overtones and sounds like a whistle
        const { from, note, gain: push = 0, tone } = this.data.thickString || {};
        const thick = midiNote >= from && samples.find(s => s.midiNote === note);
        const nearest = thick || this._findNearestSample(midiNote, samples);
        if (!nearest) return null;
        const same = samples.filter(s => s.midiNote === nearest.midiNote);
        const numbered = same.filter(s => s.roundRobinIndex !== undefined).sort((a, b) => a.roundRobinIndex - b.roundRobinIndex);
        const takes = (numbered.length ? numbered : [nearest])
            .map(s => ({ ...this._mapSample(s, this.sampleBuffers.get(s.url), midiNote), velocityRange: s.velocityRange }));
        if (thick) takes.forEach((take) => { take.gain *= 10 ** (push / 20); take.tone = tone; });
        return { ...takes[0], takes };
    }

    /** How a key plays a recording, with the measured faults of the recording put right. */
    _mapSample(sample, buffer, midiNote) {
        const { pitch, gain, startAt } = recordingCorrection(sample.url) || { pitch: 0, gain: 1, startAt: 0 };
        return {
            buffer,
            baseNote: sample.midiNote,
            baseName: sample.note,
            pitchShift: midiNote - sample.midiNote + pitch, // semitones
            gain,
            startAt, // seconds
            url: sample.url,
            sustainLoop: sample.sustainLoop
        };
    }

    /**
     * Find nearest sample for a MIDI note
     * @private
     */
    _findNearestSample(midiNote, sortedSamples) {
        if (sortedSamples.length === 0) return null;

        // Find sample with minimum distance
        let nearestSample = sortedSamples[0];
        let minDistance = Math.abs(midiNote - sortedSamples[0].midiNote);

        for (const sample of sortedSamples) {
            const distance = Math.abs(midiNote - sample.midiNote);

            if (distance < minDistance) {
                minDistance = distance;
                nearestSample = sample;
            }
        }

        return nearestSample;
    }

    /**
     * Play a note
     * ✅ VELOCITY LAYERS: Now selects sample based on velocity
     */
    noteOn(midiNote, velocity = 100, startTime = null, extendedParams = null) {
        if (!this._isInitialized) {
            console.warn(`${this.name}: Not initialized`);
            return;
        }

        const time = roundToSample(this.audioContext, startTime ?? this.audioContext.currentTime);

        // ✅ VELOCITY CURVE: Apply velocity curve
        const mappedVelocity = VelocityCurve.apply(velocity, this.velocityCurveType, this.velocityCurveOptions);

        const useChop = this._shouldUseSampleChop();
        /*
        if (import.meta.env.DEV) {
            console.log(`[SampleChop][Multi] noteOn ${this.name}`, {
                midiNote,
                mode: this.sampleChopMode,
                loopEnabled: this.sampleChop?.loopEnabled,
                sliceCount: this.sampleChop?.slices?.length || 0,
                useChop
            });
        }
        */

        if (useChop) {
            this._trackNoteOn(midiNote, mappedVelocity, time);
            if (this.activeNotes.size === 1) {
                this._startSampleChopPlayback(time);
            }
            return;
        }

        const pad = padAt(this.data.pads, midiNote);
        if (this.data.pads && (!pad || pad.muted)) return;

        // ✅ VELOCITY LAYERS: Get sample mapping for this note and velocity
        const mapping = this._getSampleMapping(midiNote, mappedVelocity);

        if (!mapping) {
            console.warn(`${this.name}: No sample for MIDI note ${midiNote} at velocity ${mappedVelocity}`);
            return;
        }

        try {
            if (pad) return this._hitPad(pad, midiNote, mappedVelocity, time, mapping, extendedParams);

            // Cut itself: one note at a time; notes that start together stay together
            let next = Infinity; // an export may write the notes out of order
            if (this.data.cutItself === true) {
                this.voicePool.choke(time, CHOKE_FADE, false, (sounding) => sounding.startTime < time - 0.001);
                next = this.voicePool.nextStart(time + 0.001);
            }

            // ✅ NEW: Allocate voice from pool (with voice stealing if needed)
            const voice = this.voicePool.allocate(midiNote, true);

            if (!voice) {
                console.warn(`${this.name}: No voice available for note ${midiNote}`);
                return;
            }

            // Calculate frequency for the note
            const frequency = this.midiToFrequency(midiNote);

            // ✅ PHASE 2: Trigger voice with sample data and extended params
            const hand = (this.data.vibrato || this.data.legato) && this.hand.play(midiNote, time, this.data);
            voice.trigger(midiNote, mappedVelocity, frequency, time, mapping, this.data, this._voiceParams(hand ? { ...extendedParams, hand } : extendedParams));

            const cutAt = Math.min(next, chokeOthers(this, time) ?? Infinity);
            if (cutAt < Infinity) voice.stop(cutAt, CHOKE_FADE);
            if (this.data.oneShot) this.voicePool.release(midiNote, time + this._ringTime(mapping));

            // ✅ SYMPATHETIC RESONANCE: Trigger harmonic resonances
            if (this.sympatheticResonance && this.sympatheticResonanceEnabled) {
                this.sympatheticResonance.trigger(midiNote, mappedVelocity, time);
            }

            // Track note
            this._trackNoteOn(midiNote, mappedVelocity, time);

        } catch (error) {
            console.error(`❌ MultiSample noteOn failed:`, error);
        }
    }

    /** A note of the song that is not part of this render: it only takes its turn between the takes. */
    passNote(midiNote, velocity = 100) {
        const pad = padAt(this.data.pads, midiNote);
        if (this._shouldUseSampleChop() || (this.data.pads && (!pad || pad.muted))) return;
        this._getSampleMapping(midiNote, VelocityCurve.apply(velocity, this.velocityCurveType, this.velocityCurveOptions));
        this.hand?.pass();
    }

    /** One drum of a kit: it rings out by itself, and pads that choke each other end where the next one sounds. */
    _hitPad(pad, midiNote, velocity, time, mapping, extendedParams) {
        const live = !this.voicePool.isOffline;
        if (live) this.hits = this.hits.filter((hit) => hit.time > this.audioContext.currentTime - 1);
        const together = (note) => {
            const other = padAt(this.data.pads, note);
            return other === pad ? Boolean(pad.keys) : other?.choke === pad.choke;
        };
        if (pad.choke) this.voicePool.choke(time, CHOKE_FADE, false, (voice) => together(voice.currentNote));

        const voice = this.voicePool.allocate(midiNote, true);
        if (!voice) return;
        if (this.alone) this._lead(voice, pad);
        if (this.ways) this._send(voice, pad);
        const pan = Math.max(-1, Math.min(1, pad.pan + (extendedParams?.pan ?? 0)));
        const sound = {
            ...mapping,
            pitchShift: mapping.pitchShift - (midiNote - mapping.baseNote) + padPitch(pad, midiNote),
            // A panner takes 3 dB from a mono recording, even one that is hardly moved
            gain: mapping.gain * pad.gain * (pan && mapping.buffer.numberOfChannels === 1 ? Math.SQRT2 : 1),
        };
        const short = pad.decay < FULL_DECAY;
        const shape = short ? { ...this.data, envelopeEnabled: true, attack: 0, decay: pad.decay, sustain: 0 } : this.data;
        voice.trigger(midiNote, velocity, this.midiToFrequency(midiNote), time, sound, shape, this._voiceParams({ ...extendedParams, pan }));

        // An export may write the hats out of order: this hit also ends where a later one is already waiting
        const next = pad.choke ? Math.min(...this.hits.filter((hit) => hit.time > time && together(hit.note)).map((hit) => hit.time)) : Infinity;
        if (next < Infinity) voice.stop(next, CHOKE_FADE);
        this.hits.push({ note: midiNote, time, velocity });
        this.voicePool.release(midiNote, time + Math.min(this._ringTime(sound), short ? pad.decay / 1000 + 0.01 : Infinity));
        this._trackNoteOn(midiNote, velocity, time);
    }

    /**
     * Another instrument in the same channel. Until its recordings have arrived the old one goes on, and everything
     * that was set meanwhile waits with them: an envelope that was made for a guitar does not belong on a piano.
     * `arriving` is that wait, and `company` what has to be ready at the same moment (see LayeredInstrument).
     */
    _changeRecordings(params) {
        const { multiSamples, ...coming } = { ...this.coming, ...params };
        this.coming = { multiSamples, ...coming };
        const own = SampleLoader.preloadInstrument({ name: this.name, multiSamples }, this.audioContext).then(async (buffers) => {
            await this.company;
            if (this.arriving !== own) return; // changed again
            this.arriving = this.coming = this.company = null;
            if (!this.voicePool) return; // gone
            if (buffers.size) {
                this.multiSamples = this.data.multiSamples = multiSamples;
                this.sampleBuffers = buffers;
                this.roundRobinCounters.clear();
                this.voicePool.voices.forEach((voice) => voice.stretchedBufferCache.clear());
                this.sampleMap = this._buildSampleMap();
            }
            this.updateParameters(coming);
        });
        this.arriving = own;
    }

    /** Does it still play the recordings it had before? */
    get settling() {
        return Boolean(this.arriving);
    }

    /** Other recordings on the pads. The old ones play until the new ones have arrived. */
    async _loadRecordings(samples) {
        this.multiSamples = samples;
        const loaded = await SampleLoader.preloadInstrument({ name: this.name, multiSamples: samples }, this.audioContext);
        if (this.multiSamples !== samples || !this.voicePool) return; // changed again, or gone
        loaded.forEach((buffer, url) => this.sampleBuffers.set(url, buffer));
        const wanted = new Set(samples.map(({ url }) => url));
        [...this.sampleBuffers.keys()].filter((url) => !wanted.has(url)).forEach((url) => this.sampleBuffers.delete(url));
        this.roundRobinCounters.clear();
        this.sampleMap = this._buildSampleMap();
    }

    /**
     * The recording a key plays at this velocity; repeated hits take turns between its takes. Soft and hard
     * hits count for themselves, else every accent of a steady pattern would fall on the same take.
     */
    _getSampleMapping(midiNote, velocity) {
        let entry = this.sampleMap.get(midiNote);
        if (entry instanceof Map) {
            entry = entry.get(Math.max(0, Math.min(127, Math.round(velocity)))) || entry.values().next().value;
        }
        if (!entry || entry.takes.length < 2) return entry || null;

        const layer = `${midiNote} ${entry.url}`;
        const turn = this.roundRobinCounters.get(layer) || 0;
        this.roundRobinCounters.set(layer, turn + 1);
        return entry.takes[turn % entry.takes.length];
    }

    /**
     * Stop a note
     * @param {number|null} midiNote - MIDI note to stop (null = stop all)
     * @param {number|null} stopTime - When to stop (AudioContext time)
     * @param {number|null} releaseVelocity - Note-off velocity (0-127, null = default)
     */
    noteOff(midiNote = null, stopTime = null, releaseVelocity = null) {
        if (!this._isInitialized) {
            return;
        }

        if (this._shouldUseSampleChop()) {
            if (midiNote !== null) {
                this._trackNoteOff(midiNote);
            } else {
                this.activeNotes.clear();
                this._isPlaying = false;
            }

            if (this.activeNotes.size === 0) {
                this._stopSampleChopPlayback();
            }
            return;
        }

        const time = stopTime !== null ? stopTime : this.audioContext.currentTime;
        this.hand.release(midiNote, time);

        // A struck drum rings on after the note ends; only a stop or a choke silences it
        if (this.data.oneShot) {
            if (midiNote !== null) return this._trackNoteOff(midiNote);
            forgetHits(this);
            this.hits = [];
            this.voicePool.choke(time, STOP_FADE, true);
        }

        try {
            if (midiNote !== null) {
                // ✅ RELEASE VELOCITY: Release specific note via voice pool with release velocity
                this.voicePool.release(midiNote, time, releaseVelocity);

                // ✅ SYMPATHETIC RESONANCE: Release harmonic resonances
                if (this.sympatheticResonance && this.sympatheticResonanceEnabled && typeof this.sympatheticResonance.release === 'function') {
                    this.sympatheticResonance.release(midiNote, time);
                }
                this._trackNoteOff(midiNote);
                if (this.sampleChop?.loopEnabled && this.activeNotes.size === 0) {
                    this._stopSampleChopPlayback();
                }
            } else {
                // ✅ NEW: Release all notes via voice pool
                // ✅ NEW: Support fadeTime parameter for smoother loop restart
                const fadeTime = releaseVelocity !== null ? null : (arguments[3] || null); // Get fadeTime from 4th argument if provided
                this.voicePool.releaseAll(time, fadeTime);
                this.activeNotes.clear();
                this._stopSampleChopPlayback();
            }

        } catch (error) {
            console.error(`❌ MultiSample noteOff failed:`, error);
        }
    }

    /** Another channel of the same choke group sounds at `time`. */
    choke(time) {
        this.voicePool?.choke(time, CHOKE_FADE);
    }

    /** How long a recording lasts at the speed this key plays it. */
    _ringTime({ buffer, startAt = 0, pitchShift = 0 }) {
        return Math.max(0.01, (buffer.duration - startAt) / 2 ** ((pitchShift + (this.data.pitch || 0)) / 12));
    }

    /**
     * ✅ PANIC: Immediately stop all notes (for emergency stop)
     */
    stopAll() {
        if (!this._isInitialized) return;
        forgetHits(this);
        this.hits = [];
        this.hand.stop();

        console.log(`🛑 MultiSample stopAll: ${this.name} (${this.voicePool.activeVoices.size} active)`);

        // ✅ NEW: Stop all voices immediately via voice pool
        this.voicePool.stopAll();
        this.sympatheticResonance?.stopAll?.();

        this.activeNotes.clear();
        this._isPlaying = false;
        this._stopSampleChopPlayback();
    }

    /**
     * Update parameters in real-time
     * Called when user changes parameters in the editor
     */
    updateParameters(params) {
        if (params.multiSamples?.length && !this.data.pads && !params.pads) {
            if (!sameFiles(params.multiSamples, this.multiSamples)) return this._changeRecordings(params);
            this.arriving = this.coming = this.company = null; // back again before the others came
        }
        if (this.arriving) return Object.assign(this.coming, params);

        // Update internal data
        Object.keys(params).forEach(key => {
            if (params[key] !== undefined) {
                this.data[key] = params[key];
            }
        });

        if (params.pads && params.multiSamples) this._loadRecordings(params.multiSamples);
        else if (params.thickString !== undefined && this.sampleMap) this.sampleMap = this._buildSampleMap();

        // ✅ SAMPLE START MODULATION: Update sampleStart and sampleStartModulation
        if (params.sampleStart !== undefined) {
            this.data.sampleStart = params.sampleStart;
            console.log(`🎚️ Sample start updated: ${params.sampleStart}`);
        }

        if (params.sampleStartModulation !== undefined) {
            this.data.sampleStartModulation = params.sampleStartModulation;
            console.log(`🎚️ Sample start modulation updated:`, params.sampleStartModulation);
        }

        if (params.sampleChopMode !== undefined) {
            const nextMode = params.sampleChopMode;
            if (nextMode !== this.sampleChopMode) {
                this.sampleChopMode = nextMode;
                this.data.sampleChopMode = nextMode;
                if (nextMode !== 'chop') {
                    this._stopSampleChopPlayback();
                } else if (this.activeNotes.size > 0) {
                    const restartTime = this.audioContext ? this.audioContext.currentTime : undefined;
                    this._startSampleChopPlayback(restartTime);
                }
            }
        }

        if (params.sampleChop !== undefined) {
            this._updateSampleChopPattern(params.sampleChop);
        }

        // Update master gain if volume/gain changed
        if (params.gain !== undefined && this.masterGain) {
            for (const { gain } of this._waysOut) gain.gain.setValueAtTime(this._level(), this.audioContext.currentTime);
        }

        if (params.filterCutoff !== undefined && this.toneFilter) {
            for (const { tone } of this._waysOut) tone.frequency.setTargetAtTime(this._toneHz(), this.audioContext.currentTime, 0.015);
        }

        // ADSR and pitch are used by the next noteOn via trigger()
        // No need to update active voices, they keep their envelope

    }

    /**
     * Cleanup
     */
    dispose() {
        forgetHits(this);
        // ✅ NEW: Dispose voice pool
        if (this.voicePool) {
            this.voicePool.dispose();
            this.voicePool = null;
        }
        this.activeNotes.clear(); // they went with their voices

        // The recordings leave the memory with whoever plays them last (see AudioBufferPool)
        this.arriving = this.coming = this.company = null;
        this.sampleBuffers = new Map();
        this.sampleMap = null;

        for (const ways of [this.alone, this.ways]) ways?.forEach(({ gain, tone }) => { gain.disconnect(); tone.disconnect(); });
        this.alone = this.ways = null;

        // Disconnect master gain
        if (this.masterGain) {
            try {
                this.toneFilter?.disconnect();
                this.masterGain.disconnect();
            } catch (e) {
                // Already disconnected
            }
        }

        super.dispose();

        console.log(`🗑️ MultiSample disposed: ${this.name}`);
    }

    /**
     * ===================== SAMPLE CHOP HELPERS =====================
     */

    _shouldUseSampleChop() {
        const result = Boolean(
            this.sampleChopMode === 'chop' &&
            this.sampleChop &&
            this.sampleChop.loopEnabled &&
            Array.isArray(this.sampleChop.slices) &&
            this.sampleChop.slices.length > 0
        );
        /*
        if (import.meta.env.DEV) {
            console.log(`[SampleChop][Multi] _shouldUseSampleChop ${this.name}`, {
                mode: this.sampleChopMode,
                loopEnabled: this.sampleChop?.loopEnabled,
                sliceCount: this.sampleChop?.slices?.length || 0,
                result
            });
        }
        */
        return result;
    }

    _updateSampleChopPattern(pattern) {
        this.sampleChop = JSON.parse(JSON.stringify(pattern || createDefaultSampleChopPattern()));
        this.data.sampleChop = this.sampleChop;

        if (this.sampleChopMode === 'chop' && this.sampleChop.loopEnabled && (this._chopTimer || this.activeNotes.size > 0)) {
            const restartTime = this.audioContext ? this.audioContext.currentTime : undefined;
            this._startSampleChopPlayback(restartTime);
        }
    }

    _startSampleChopPlayback(startTime = this.audioContext.currentTime) {
        if (this.sampleChopMode !== 'chop') {
            if (import.meta.env.DEV) {
                console.log(`[SampleChop][Multi] start aborted: mode=${this.sampleChopMode}`);
            }
            return;
        }
        if (!this.sampleChop || !this.sampleChop.loopEnabled) {
            if (import.meta.env.DEV) {
                console.log(`[SampleChop][Multi] start aborted: loopEnabled=${this.sampleChop?.loopEnabled}`);
            }
            return;
        }

        const hasSlices = Array.isArray(this.sampleChop.slices) && this.sampleChop.slices.length > 0;
        if (!hasSlices) {
            if (import.meta.env.DEV) {
                console.log('[SampleChop][Multi] start aborted: no slices');
            }
            return;
        }

        this._stopSampleChopPlayback();

        const tempo = this._getSampleChopTempo();
        const secondsPerStep = (60 / Math.max(tempo, 1)) / 4; // 16th-note grid

        if (import.meta.env.DEV) {
            console.log('[SampleChop][Multi] start', {
                tempo,
                secondsPerStep,
                startTime
            });
        }

        this._chopStartTime = startTime;
        this._chopSecondsPerStep = secondsPerStep || 0.125;
        this._chopLoopIteration = 0;
        this._lastChopStep = -1;
        this._activeChopSliceId = null;

        this._chopTimer = setInterval(() => {
            try {
                this._applySampleChopFrame();
            } catch (error) {
                console.error('SampleChop playback error:', error);
            }
        }, 40);

        this._applySampleChopFrame();
    }

    _stopSampleChopPlayback() {
        if (this._chopTimer) {
            clearInterval(this._chopTimer);
            this._chopTimer = null;
        }
        if (this._sampleChopReleaseTimeout) {
            clearTimeout(this._sampleChopReleaseTimeout);
            this._sampleChopReleaseTimeout = null;
        }
        try {
            this.voicePool.release(this._sampleChopMidiNote, this.audioContext.currentTime);
        } catch (e) {
            // Voice may not be active
        }
        this._chopStartTime = 0;
        this._chopSecondsPerStep = 0;
        this._activeChopSliceId = null;
        this._lastChopStep = -1;
    }

    _applySampleChopFrame() {
        if (!this.sampleChop || !this.sampleChop.loopEnabled) {
            return;
        }
        if (!Array.isArray(this.sampleChop.slices) || this.sampleChop.slices.length === 0) {
            return;
        }
        if (!this._chopSecondsPerStep) {
            return;
        }

        const loopDuration = this.sampleChop.length * this._chopSecondsPerStep;
        if (!loopDuration || loopDuration <= 0) {
            if (import.meta.env.DEV) {
                console.log('[SampleChop][Multi] invalid loopDuration', {
                    length: this.sampleChop.length,
                    secondsPerStep: this._chopSecondsPerStep
                });
            }
            return;
        }

        const currentTime = this.audioContext.currentTime;
        const elapsed = currentTime - this._chopStartTime;
        const loopPosition = ((elapsed % loopDuration) + loopDuration) % loopDuration;
        const stepFloat = loopPosition / this._chopSecondsPerStep;

        const activeSlice = this._findActiveChopSlice(stepFloat);
        if (import.meta.env.DEV) {
            console.log('[SampleChop][Multi] frame', {
                elapsed: elapsed.toFixed(3),
                stepFloat: stepFloat.toFixed(2),
                activeSlice: activeSlice?.id || null
            });
        }

        if (activeSlice?.id !== this._activeChopSliceId) {
            if (!activeSlice && this._activeChopSliceId) {
                this._releaseSampleChopVoice();
            }
            this._activeChopSliceId = activeSlice ? activeSlice.id : null;
            if (activeSlice) {
                this._triggerSampleChopSlice(activeSlice);
            }
        }

        this._lastChopStep = stepFloat;
    }

    _triggerSampleChopSlice(slice) {
        if (!slice) {
            return;
        }

        const baseMidi = this.multiSamples[0]?.midiNote ?? this.data?.baseNote ?? 60;
        const mapping = this._getSampleMapping(baseMidi, 100) || this._getSampleMapping(slice.midiNote ?? baseMidi, 100);
        if (!mapping || !mapping.buffer) {
            return;
        }

        const voice = this.voicePool.allocate(this._sampleChopMidiNote, false);
        if (!voice) {
            return;
        }

        const now = this.audioContext.currentTime;
        const bufferDuration = mapping.buffer.duration || 0.001;
        const startOffset = clampValue(slice.startOffset ?? 0, 0, 0.99);
        const endOffset = clampValue(slice.endOffset ?? 1, startOffset + 0.01, 1);
        const sliceDuration = Math.max(0.01, (endOffset - startOffset) * bufferDuration);
        const slicePitch = slice.pitch ?? 0;
        const sliceGain = clampValue(slice.gain ?? 1, 0, 2);
        const velocity = Math.max(1, Math.min(127, Math.round(sliceGain * 100)));
        const frequency = this.midiToFrequency(baseMidi + slicePitch);

        const sampleData = {
            ...mapping,
            pitchShift: (mapping.pitchShift ?? (baseMidi - (mapping.baseNote ?? baseMidi)))
        };

        voice.trigger(
            this._sampleChopMidiNote,
            velocity,
            frequency,
            now,
            sampleData,
            this.data,
            {
                sampleSlice: {
                    startOffset,
                    endOffset,
                    duration: sliceDuration,
                    pitch: slicePitch,
                    gain: sliceGain,
                    loop: Boolean(slice.loop),
                    reverse: Boolean(slice.reverse)
                },
                pan: slice.pan ?? 0
            }
        );

        if (this._sampleChopReleaseTimeout) {
            clearTimeout(this._sampleChopReleaseTimeout);
            this._sampleChopReleaseTimeout = null;
        }

        if (!slice.loop) {
            this._sampleChopReleaseTimeout = setTimeout(() => {
                try {
                    this.voicePool.release(this._sampleChopMidiNote, this.audioContext.currentTime);
                } catch (e) {
                    // Already released
                }
                this._sampleChopReleaseTimeout = null;
            }, sliceDuration * 1000);
        }
    }

    _releaseSampleChopVoice() {
        if (this._sampleChopReleaseTimeout) {
            clearTimeout(this._sampleChopReleaseTimeout);
            this._sampleChopReleaseTimeout = null;
        }
        try {
            this.voicePool.release(this._sampleChopMidiNote, this.audioContext.currentTime);
        } catch (e) {
            // Already released
        }
    }

    _findActiveChopSlice(stepFloat) {
        const patternLength = this.sampleChop.length || 0;
        if (!patternLength) {
            return null;
        }

        const normalizedStep = ((stepFloat % patternLength) + patternLength) % patternLength;
        const slices = this.sampleChop.slices || [];

        for (let i = 0; i < slices.length; i += 1) {
            const slice = slices[i];
            const start = slice.startStep ?? 0;
            const end = slice.endStep ?? start;
            if (end <= start) continue;

            if (normalizedStep >= start && normalizedStep < end) {
                return slice;
            }
        }

        return null;
    }

    _getSampleChopTempo() {
        if (this.sampleChop && this.sampleChop.tempo) {
            return this.sampleChop.tempo;
        }
        return 140;
    }

    /**
     * Get capabilities
     */
    get capabilities() {
        return {
            supportsPolyphony: true,
            supportsPitchBend: true,
            supportsVelocity: true,
            supportsAftertouch: false,
            maxVoices: this.maxPolyphony,
            multiSampled: true,
            sampleCount: this.multiSamples.length,
            hasVoiceStealing: true // ✅ NEW: Supports voice stealing
        };
    }

    /**
     * Get sample info for a MIDI note
     */
    getSampleInfo(midiNote) {
        const mapping = this.sampleMap?.get(midiNote);

        if (!mapping) {
            return null;
        }

        return {
            midiNote,
            noteName: this.midiToNoteName(midiNote),
            baseNote: mapping.baseNote,
            baseName: mapping.baseName,
            pitchShift: mapping.pitchShift,
            url: mapping.url,
            buffer: {
                duration: mapping.buffer.duration,
                channels: mapping.buffer.numberOfChannels,
                sampleRate: mapping.buffer.sampleRate
            }
        };
    }

    /**
     * Get debug info
     */
    getState() {
        return {
            ...this.getDebugInfo(),
            multiSamples: this.multiSamples.length,
            activeVoices: this.voicePool?.activeVoices.size || 0, // ✅ NEW: Voice pool count
            maxVoices: this.maxPolyphony,
            sampleMapSize: this.sampleMap?.size || 0,
            samples: this.multiSamples.map(s => ({
                note: s.note,
                midiNote: s.midiNote,
                url: s.url.split('/').pop()
            }))
        };
    }
}
