/**
 * The studio without its windows, for `scripts/studio`: opens a project the way the studio does and plays it through the same render.
 * Dev server only. What it makes stays on `window.studio` until the script has fetched it.
 */
import { NativeAudioEngineFacade } from '@/lib/core/NativeAudioEngineFacade';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { AudioContextService } from '@/lib/services/AudioContextService';
import { EngineStateSyncService } from '@/lib/services/EngineStateSyncService';
import { effectRegistry } from '@/lib/audio/EffectRegistry';
import { EffectFactory } from '@/lib/audio/effects/EffectFactory';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { exportManager } from '@/lib/audio/AudioExportManager';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { gridOf, songSeconds } from '@/lib/audio/songPart';
import { paintMap } from '@/lib/listening/paint';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let engine = null;

const gridFor = (bar, bars) => gridOf(useArrangementStore.getState(), usePlaybackStore.getState().bpm, bar, bars);

async function open(project) {
  if (!engine) {
    engine = new NativeAudioEngineFacade();
    await engine.initialize(); await engine.resumeAudioContext();
    // As useSystemBoot does it: effects that are not loaded before the project comes stay out of it
    await engine.workletManager.loadMultipleWorklets([{ path: '/worklets/wasm-sampler-processor.js', name: 'wasm-sampler-processor' }, ...EffectFactory.getWorkletConfigs()]);
    AudioEngineGlobal.set(engine); await AudioContextService.setAudioEngine(engine);
  }
  await ProjectSerializer.clearAll(); await ProjectSerializer.deserialize(project);
  const sync = EngineStateSyncService.getInstance(); await sync.syncMixerTracks(); await sync.syncInstrumentsToMixerInserts(true);
  const missing = () => [
    ...project.instruments.filter(({ id }) => !engine.instruments.has(id)).map(({ name, id }) => `instrument ${name || id}`),
    ...useMixerStore.getState().mixerTracks.filter((t) => (engine.mixerInserts.get(t.id)?.effects?.size || 0) < (t.insertEffects?.length || 0)).map((t) => `effects of ${t.name}`),
  ];
  for (let i = 0; i < 200 && missing().length; i++) await wait(100);
  if (missing().length) throw new Error(`Not loaded: ${missing().join(', ')}`);
  await wait(300);
  const bpm = usePlaybackStore.getState().bpm, { mixerTracks } = useMixerStore.getState(), groups = new Set(mixerTracks.map((t) => t.output).filter((id) => id && id !== 'master'));
  return { bpm, seconds: songSeconds(useArrangementStore.getState(), bpm), channels: mixerTracks.filter((t) => t.id !== 'master').map(({ id, name }) => ({ id, name: name || id, group: groups.has(id) })) };
}

/** @param {[number, number] | null} part in seconds */
async function render(part, withChannels) {
  let channels = new Map();
  const buffer = await exportManager.renderSong(null, { ...(part && { part }), ...(withChannels && { onChannels: (all) => { channels = all; } }) });
  const heard = [...channels].filter(([, pair]) => pair?.some((x) => x.some((v) => Math.abs(v) > 1e-5)));
  studio.sounds = [[0, 1].map((side) => buffer.getChannelData(Math.min(side, buffer.numberOfChannels - 1))), ...heard.map(([, pair]) => pair)];
  return { rate: buffer.sampleRate, channels: heard.map(([id]) => id) };
}

/** @returns {Promise<string>} a PNG as a data URL */
async function paint(pictures, width, height) {
  await document.fonts?.ready;
  const canvas = document.createElement('canvas'), head = 22; canvas.width = width; canvas.height = pictures.length * (height + head);
  const ctx = canvas.getContext('2d'), load = async (sound) => sound && { ...sound, map: { ...sound.map, level: new Float32Array(await (await fetch(sound.map.url)).arrayBuffer()) } };
  ctx.fillStyle = '#171512'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const [i, { title, view, sound, against, options }] of pictures.entries()) {
    const one = document.createElement('canvas'); one.width = width; one.height = height;
    paintMap(one.getContext('2d'), { ...view, w: width, h: height }, await load(sound), await load(against), options);
    ctx.fillStyle = '#f2efea'; ctx.font = '600 13px system-ui, sans-serif'; ctx.fillText(title, 8, i * (height + head) + 15); ctx.drawImage(one, 0, i * (height + head) + head);
  }
  return canvas.toDataURL('image/png');
}

/** What every effect takes, for `check`. */
const effects = () => [...effectRegistry.effects].map(([type, { parameters }]) => [type, parameters || []]);

const studio = window.studio = { effects, gridFor, open, render, paint, sounds: [] };
