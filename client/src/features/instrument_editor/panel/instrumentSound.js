import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { getPreviewManager } from '@/lib/audio/preview';
import { patchKeys, patchToEngine } from '@/lib/audio/synth/synthPatch';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';

async function stretch(instrument, on) {
  if (on && !instrument.timeStretcher) {
    const { TimeStretcher } = await import('@/lib/audio/dsp/TimeStretcher');
    instrument.timeStretcher = new TimeStretcher(instrument.audioContext);
  }
  instrument.timeStretchEnabled = on;
  instrument.voicePool?.voices.forEach((voice) => {
    voice.timeStretcher = instrument.timeStretcher;
    voice.timeStretchEnabled = on;
  });
}

/** Make the running instrument, and the one behind the preview keys, sound like `patch`. */
export function hearPatch(id, type, patch, keys = patchKeys(type)) {
  const preview = getPreviewManager();
  const message = patchToEngine(type, patch, keys);
  const running = [
    AudioEngineGlobal.get()?.instruments?.get(id),
    preview?.currentInstrument?.id === id ? preview.previewInstrument : null,
  ];
  for (const instrument of running) {
    if (!instrument) continue;
    instrument.updateParameters?.(message);
    // The multi-sampler reads these two from its own fields
    if (message.velocityCurveType !== undefined) instrument.velocityCurveType = message.velocityCurveType;
    if (message.timeStretchEnabled !== undefined) stretch(instrument, message.timeStretchEnabled);
  }
}

/** Hear it and keep it in the project. */
export function applyPatch(instrument, patch, extra) {
  hearPatch(instrument.id, instrument.type, patch);
  useInstrumentsStore.getState().updateInstrument(instrument.id, { ...patch, ...extra }, false);
}
