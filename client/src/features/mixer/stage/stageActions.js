/** Everything the stage changes in the mix. The values live in the mixer store and are saved with the project. */
import { useMixerStore } from '@/store/useMixerStore';
import { onMixerRewind } from '@/store/mixerHistory';
import { pluginRegistry } from '@/config/pluginConfig';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';

const store = () => useMixerStore.getState();
const find = (id) => store().mixerTracks.find((t) => t.id === id);
const clone = (x) => JSON.parse(JSON.stringify(x));
const effectOf = (track, type) => track?.insertEffects?.find((fx) => fx.type === type && !fx.bypass);

export const flatBands = () => clone(pluginRegistry.MultiBandEQ.defaultSettings.bands);
export const bandsOf = (track) => effectOf(track, 'MultiBandEQ')?.settings?.bands || null;

// A new effect needs a moment to load. The mix shows a change at once; its latest settings wait here for the sound.
const waiting = new Map();
const timers = new Set();
onMixerRewind(() => waiting.clear()); // or an effect that was just taken back would be put there again
const isLive = (trackId, effectId) => Boolean(AudioEngineGlobal.get()?.mixerInserts?.get(trackId)?.effects?.has(effectId));

function deliver(trackId, type, tries = 0) {
  const key = `${trackId}|${type}`;
  const fx = find(trackId) && (effectOf(find(trackId), type) || store().handleMixerEffectAdd(trackId, type));
  if (fx) store().handleMixerEffectChange(trackId, fx.id, waiting.get(key));
  if ((fx && isLive(trackId, fx.id)) || !find(trackId) || tries > 80) { waiting.delete(key); return; }
  if (timers.has(key)) return;
  timers.add(key);
  setTimeout(() => { timers.delete(key); if (waiting.has(key)) deliver(trackId, type, tries + 1); }, 60);
}

export function setEffect(trackId, type, settings) {
  const key = `${trackId}|${type}`;
  waiting.set(key, { ...waiting.get(key), ...settings });
  deliver(trackId, type);
}

export const setBands = (trackId, bands) => setEffect(trackId, 'MultiBandEQ', { bands });

// --- Space: how much of a channel goes to the shared reverb ---

export const spaceBus = () => store().mixerTracks.find((t) => t.type === 'bus' && effectOf(t, 'ModernReverb')) || null;
export const spaceOf = (track, bus) => (bus && track?.sends?.find((s) => s.busId === bus.id)?.level) || 0;

export function setSpace(trackId, level, busName) {
  const value = Math.round(Math.max(0, Math.min(1, level)) * 100) / 100;
  let bus = spaceBus();
  if (!bus) {
    if (value <= 0) return;
    const { activeChannelId, addTrack, setTrackName, setActiveChannelId } = store();
    const id = addTrack('bus');
    setTrackName(id, busName);
    setActiveChannelId(activeChannelId);
    setEffect(id, 'ModernReverb', { direct: 0, wet: 1 });
    bus = find(id);
  }
  if (bus.id === trackId) return;
  if (find(trackId)?.sends?.some((s) => s.busId === bus.id)) store().updateSendLevel(trackId, bus.id, value);
  else if (value > 0) store().addSend(trackId, bus.id, value, false);
}

// --- Taking the mix back to an earlier moment ---

export function capture() {
  return store().mixerTracks.filter((t) => t.type !== 'master').map((t) => ({
    id: t.id, volume: t.volume, pan: t.pan, bands: clone(bandsOf(t)), sends: clone(t.sends || []),
  }));
}

export function restore(snapshot) {
  snapshot.forEach((was) => {
    const now = find(was.id);
    if (!now) return;
    if (now.volume !== was.volume) store().handleMixerParamChange(was.id, 'volume', was.volume);
    if (now.pan !== was.pan) store().handleMixerParamChange(was.id, 'pan', was.pan);
    const bands = bandsOf(now);
    if (bands && JSON.stringify(bands) !== JSON.stringify(was.bands)) setBands(was.id, was.bands || flatBands());
    const sends = now.sends || [];
    sends.filter((s) => !was.sends.some((w) => w.busId === s.busId)).forEach((s) => store().removeSend(was.id, s.busId));
    was.sends.forEach((w) => {
      const s = sends.find((x) => x.busId === w.busId);
      if (!s) { if (find(w.busId)) store().addSend(was.id, w.busId, w.level, w.preFader); }
      else if (s.level !== w.level) store().updateSendLevel(was.id, w.busId, w.level);
    });
  });
}
