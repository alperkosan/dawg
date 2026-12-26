import { noteRandom } from '../../synth/noteRandom.js';
import { ZenithSynth } from '../../synth/ZenithSynth.js';
import { ZenithSynthInstrument } from '../synth/ZenithSynthInstrument.js';
import { VoicePitch } from '../voicePitch.js';
import { backStrength } from './back.js';
import { canRecord, openBank, PLAYED } from './noteBank.js';

/** A Nova voice whose oscillators and filter are a recording. Letting go, stealing and cleaning up are Nova's own. */
class RecordedVoice extends ZenithSynth {
  constructor(context, recording) {
    super(context);
    this.recording = recording;
  }

  /** Only what is not in the recording. */
  loadPreset({ masterVolume, amplitudeEnvelope }) {
    this.setMasterVolume(masterVolume);
    this.setAmplitudeEnvelope(amplitudeEnvelope);
  }

  noteOn(midiNote, velocity, startTime, extendedParams) {
    const { context, recording: { buffer, note, loopStart, loopEnd } } = this;
    const time = startTime ?? context.currentTime;
    const source = context.createBufferSource();
    Object.assign(source, { buffer, loop: true, loopStart, loopEnd });
    const drift = (noteRandom(this.number, midiNote)() - 0.5) * 3.2; // as every Nova voice has
    source.playbackRate.setValueAtTime(2 ** ((midiNote - note + drift / 100) / 12), time);
    this.amplitudeGain = context.createGain();
    this.amplitudeGain.gain.setValueAtTime(0, time);
    source.connect(this.amplitudeGain);
    this.amplitudeGain.connect(this.masterGain);
    this.amplitudeEnvelope.trigger(this.amplitudeGain.gain, time, 1, velocity);
    this._pitch = new VoicePitch(context, [source.detune]);
    this._pitch.note(time, extendedParams?.wheel, extendedParams?.slide);
    source.start(time);
    this.oscillators = [source];
    this.currentNote = midiNote;
    this.isPlaying = true;
  }
}

/** The same voice while its recording is being made: played with the same strength, and only as loud as asked. */
class LiveVoice extends ZenithSynth {
  noteOn(midiNote, velocity, startTime, extendedParams) {
    super.noteOn(midiNote, PLAYED, startTime, extendedParams);
    this.masterGain.gain.setValueAtTime(this.masterVolume * (backStrength(velocity) / backStrength(PLAYED)), startTime ?? this.context.currentTime);
  }
}

/** Nova, played from recordings wherever there is one. */
export class RecordedSynth extends ZenithSynthInstrument {
  notes = [];

  /** Once the sound has been set. `home` is the key around which it will be played. Resolves when that is recorded. */
  record(home) {
    this.home = home;
    this.bank?.release();
    this.bank = canRecord(this.preset) ? openBank(this.preset, this.audioContext.sampleRate) : null;
    if (!this.bank || this._isOfflineContext()) return null;
    this.bank.prepare(this.notes);
    return this.bank.prepareAround(home);
  }

  /** Resolves when these notes will be played from recordings. */
  prepare(notes) {
    this.notes = notes;
    return this.bank?.prepare(notes);
  }

  _newVoice(midiNote) {
    const recording = this.bank?.find(midiNote);
    if (recording) return new RecordedVoice(this.audioContext, recording);
    return this.bank ? new LiveVoice(this.audioContext) : super._newVoice(midiNote);
  }

  updateBPM(bpm) {
    super.updateBPM(bpm);
    if (this.bank) this.record(this.home); // a synced sound has other recordings now, any other the same
  }

  dispose() {
    this.bank?.release();
    this.bank = null;
    super.dispose();
  }
}
