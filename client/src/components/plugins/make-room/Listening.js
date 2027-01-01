/**
 * What only this window hears: the song as it was before Dalgakıran, and the kick and the bass alone. Nothing of it is written
 * into the project; it is lent to the running channels and taken back from what the project says at that moment. One window
 * at a time, and never longer than the song plays, the window is open and the effect is there.
 */
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { outputBusOf } from '@/lib/audio/mixerRoutes';
import { playInto } from '@/lib/audio/keyTracks';
import { MixerService } from '@/lib/services/MixerService';
import { faderGain } from '@/lib/utils/levelScale';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';

let current = null;
const running = (id) => AudioEngineGlobal.get()?.instruments?.get(id);
const factor = (db) => faderGain(db ?? 0);

/** Values for a running instrument, without a word to the project. */
function lend(id, { audioBuffer, ...values }, loan) {
  const instrument = running(id);
  if (!instrument) return;
  instrument.onLoan = loan;
  instrument.data = { ...instrument.data, ...(values.pads ? null : values) }; // it may still be the very object the project keeps
  if (values.pads) instrument.updateParameters?.(values);
  if (audioBuffer) instrument.setBuffer?.(audioBuffer);
}
/** The same names again, as the project has them now. */
function giveBack(id, names) {
  const own = useInstrumentsStore.getState().instruments.find((i) => i.id === id);
  if (own) lend(id, Object.fromEntries(names.map((name) => [name, own[name]])), false);
}

export class Listening {
  /** ended(): it was taken back without being asked. */
  constructor(node, trackId, effectId, ended) { Object.assign(this, { node, trackId, effectId, ended, old: null, trial: null, alone: null }); }

  _begin() {
    if (current && current !== this) current.end(true);
    current = this;
    if (this.stops) return;
    let was = usePlaybackStore.getState().isPlaying;
    this.stops = [
      usePlaybackStore.subscribe(({ isPlaying }) => { if (was && !isPlaying) this.end(true); was = isPlaying; }),
      useMixerStore.subscribe((s, before) => {
        if (s.mixerTracks !== before.mixerTracks && !s.mixerTracks.find((t) => t.id === this.trackId)?.insertEffects?.some((fx) => fx.id === this.effectId)) this.end(true);
        else if (this.alone && (s.soloedChannels !== before.soloedChannels || s.mutedChannels !== before.mutedChannels || s.mixerTracks !== before.mixerTracks)) this._quiet();
        else if (this.old?.fader && s.mixerTracks !== before.mixerTracks) this._fader();
      }),
    ];
  }

  _try(what) { try { what(); return true; } catch (error) { console.warn('Dalgakıran gives back what it borrowed:', error); this.end(true); return false; } }

  /** How it was: { gain, kicks: { [instrument]: values }, fader: { trackId, volume } }, or null for how it is. */
  before(old) {
    if (!old && !this.old) return true;
    this._begin();
    return this._try(() => {
      const last = this.old;
      this.old = old;
      if (last) this._returnKicks(last.kicks);
      if (old) for (const [id, values] of Object.entries(old.kicks || {})) lend(id, values, true);
      this.node?.port?.postMessage({ type: 'before', on: Boolean(old), gain: old?.gain ?? 1 });
      if (old?.fader) this._fader(); else if (last?.fader) MixerService.setInsertGain(last.fader.trackId, factor(useMixerStore.getState().mixerTracks.find((t) => t.id === last.fader.trackId)?.volume));
      this._rest();
    });
  }

  _fader() { const { trackId, volume } = this.old.fader; MixerService.setInsertGain(trackId, factor(volume)); }
  _returnKicks(kicks) { for (const [id, values] of Object.entries(kicks || {})) giveBack(id, Object.keys(values)); }

  /** Another kick in place of the one it has: { instrumentId, change }, or null. */
  kick(trial) {
    if (!trial && !this.trial) return;
    this._begin();
    this._try(() => {
      if (this.trial) giveBack(this.trial.instrumentId, Object.keys(this.trial.change));
      this.trial = trial;
      if (trial) lend(trial.instrumentId, trial.change, true);
      this._rest();
    });
  }

  /** Only these channels, with everything they pass on their way out. null: all of them again. */
  only(ids) {
    if (!ids && !this.alone) return;
    this._begin();
    this._try(() => { this.alone = ids; if (ids) this._quiet(); else this._loud(); this._rest(); });
  }

  _quiet() {
    const { mixerTracks } = useMixerStore.getState(), tracks = Object.fromEntries(mixerTracks.map((t) => [t.id, t])), open = new Set(['master']);
    for (const id of this.alone) {
      playInto(tracks, id).forEach((from) => open.add(from));
      for (let bus = outputBusOf(tracks[id]); bus && tracks[bus] && !open.has(bus); bus = outputBusOf(tracks[bus])) open.add(bus);
    }
    // Keep post-fader send taps alive. Silence only the parallel path from their output to the master.
    const keep = new Set();
    const inserts = AudioEngineGlobal.get()?.mixerInserts;
    const direct = new Set(open);
    for (const track of mixerTracks) {
      if (open.has(track.id) || !track.sends?.some((s) => s.level > 0 && direct.has(s.busId))) continue;
      const gain = inserts?.get(track.id)?.output?.gain;
      if (!gain) continue;
      keep.add(gain);
      if (!this.outputs?.has(gain)) {
        (this.outputs ||= new Map()).set(gain, gain.value);
        gain.setTargetAtTime(0, inserts.get(track.id).audioContext.currentTime, 0.003);
      }
      playInto(tracks, track.id).forEach((from) => open.add(from));
    }
    this._returnOutputs(keep);
    // A channel that is muted by hand stays mute; a solo in the mixer waits until this is over
    for (const [id, insert] of AudioEngineGlobal.get()?.mixerInserts || []) insert?.setSoloMute?.(!open.has(id));
  }
  _returnOutputs(keep) {
    for (const [gain, value] of this.outputs || []) if (!keep?.has(gain)) {
      gain.setTargetAtTime(value, AudioEngineGlobal.get()?.audioContext?.currentTime || 0, 0.003);
      this.outputs.delete(gain);
    }
  }

  _loud() { this._returnOutputs(); const { soloedChannels, mutedChannels, mixerTracks } = useMixerStore.getState(); MixerService.setSoloState(soloedChannels, mutedChannels, mixerTracks); }

  _rest() { if (this.old || this.trial || this.alone) return; this.stops?.forEach((stop) => stop()); this.stops = null; if (current === this) current = null; }

  /** Everything back. Each part by itself: one that fails must not keep the others. */
  end(told = false) {
    const { old, trial, alone } = this;
    if (!old && !trial && !alone) { this._rest(); return; }
    this.old = this.trial = this.alone = null;
    for (const back of [
      () => old && this.node?.port?.postMessage({ type: 'before', on: false }),
      () => old && this._returnKicks(old.kicks),
      () => old?.fader && MixerService.setInsertGain(old.fader.trackId, factor(useMixerStore.getState().mixerTracks.find((t) => t.id === old.fader.trackId)?.volume)),
      () => trial && giveBack(trial.instrumentId, Object.keys(trial.change)),
      () => trial && this.node?.attempt?.(null),
      () => alone && this._loud(),
    ]) try { back(); } catch (error) { console.warn('Dalgakıran could not give back a part:', error); }
    this._rest();
    if (told) this.ended?.();
  }
}
