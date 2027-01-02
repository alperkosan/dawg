import { create } from 'zustand';
import { projectFingerprint } from '@/lib/project/changeTracker';
import { STEPS, secondOf } from '@/lib/listening/grid';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { useReferenceStore } from '../reference/referenceStore';

/**
 * What the Analysis view looks at. `mine` is a stretch of the song as it was at one moment: { state, project, grid, bar, bars, buffer,
 * channels }, its seconds counted from `grid`. `place` says where the reference has the same bars: { of, grid, bar, sure }.
 */
export const useAnalysisStore = create(() => ({
  bar: null, bars: 4,
  source: 'mix',   // or the id of a mixer channel
  show: 'mine',    // 'mine' | 'reference' | 'difference'
  mine: null, place: null, result: null,
  busy: null,      // { what: 'render' | 'compare', share }
  error: null,
}));
const { setState, getState } = useAnalysisStore;

let worker = null, last = 0;
const waiting = new Map();
export function ask(task, given, transfer = []) {
  if (!worker) {
    worker = new Worker(new URL('./listen.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: { id, result, error } }) => { const one = waiting.get(id); waiting.delete(id); if (error) one?.reject(new Error(error)); else one?.resolve(result); };
    worker.onerror = (event) => { for (const { reject } of waiting.values()) reject(new Error(event.message || 'Measuring failed')); waiting.clear(); };
  }
  return new Promise((resolve, reject) => { waiting.set(++last, { resolve, reject }); worker.postMessage({ id: last, task, ...given }, transfer); });
}
/** The sounds are tens of megabytes: they go when the view is closed. */
export function closeAnalysis() {
  worker?.terminate(); worker = null; heldReference = null; waiting.clear();
  setState({ mine: null, place: null, result: null, busy: null, error: null });
}

const openProject = () => new URLSearchParams(window.location.search).get('project');
const copies = (buffer) => Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i).slice());
export const barsOfSong = async () => { const { songSeconds } = await import('@/lib/audio/songPart'), bpm = usePlaybackStore.getState().bpm || 120; return Math.max(1, Math.ceil((songSeconds(useArrangementStore.getState(), bpm) * bpm) / 240 - 1e-6)); };
export const isOld = (mine, bar, bars) => !mine || mine.project !== openProject() || mine.bar !== bar || mine.bars !== bars || mine.state !== projectFingerprint();

let heldReference = null; // the buffer the worker has
/** Measures the chosen bars: the mix, every channel, and how they differ from the reference when there is one. */
export async function measure() {
  if (getState().busy) return;
  setState({ busy: { what: 'render', share: 0 }, error: null });
  try {
    const song = useArrangementStore.getState(), bpm = usePlaybackStore.getState().bpm || 120, most = await barsOfSong();
    const bars = Math.min(getState().bars, most), bar = Math.min(getState().bar ?? 1, Math.max(1, most - bars + 1));
    setState({ bar, bars });
    if (isOld(getState().mine, bar, bars)) {
      const [{ gridOf }, { exportManager }] = await Promise.all([import('@/lib/audio/songPart'), import('@/lib/audio/AudioExportManager')]);
      const state = projectFingerprint(), inSong = gridOf(song, bpm, bar, bars), from = secondOf(inSong, bar), to = secondOf(inSong, bar + bars) + 0.25;
      let all = new Map();
      const buffer = await exportManager.renderSong((share) => setState({ busy: { what: 'render', share } }), { part: [from, to], onChannels: (channels) => { all = channels; } });
      const heard = [...all].filter(([, pair]) => pair?.some((x) => x.some((v) => Math.abs(v) > 1e-5))), own = heard.map(([id, channels]) => [id, { channels, rate: buffer.sampleRate }]), sound = { channels: copies(buffer), rate: buffer.sampleRate };
      await ask('keep', { name: 'mine', sound, own }, [...sound.channels, ...heard.flatMap(([, pair]) => pair)].map((x) => x.buffer));
      const source = heard.some(([id]) => id === getState().source) ? getState().source : 'mix';
      setState({ mine: { state, project: openProject(), grid: { ...inSong, start: inSong.start - from }, bar, bars, buffer, channels: heard.map(([id]) => id) }, source, result: null });
    }
    await compareNow();
  } catch (error) {
    console.error('The song could not be analysed:', error);
    setState({ error: 'failed' });
  } finally { setState({ busy: null }); }
}

async function compareNow() {
  const { reference } = useReferenceStore.getState(), { mine } = getState();
  if (!reference || !mine) { setState({ place: null, result: null, show: 'mine' }); return; }
  setState({ busy: { what: 'compare', share: null } });
  const { buffer } = reference, stretch = { grid: mine.grid, bar: mine.bar, bars: mine.bars };
  if (heldReference !== buffer) { const sound = { channels: copies(buffer), rate: buffer.sampleRate }; await ask('keep', { name: 'reference', sound }, sound.channels.map((x) => x.buffer)); heldReference = buffer; }
  let { place } = getState();
  if (place?.of !== buffer) place = { of: buffer, grid: await ask('grid', { name: 'reference' }), ahead: null };
  // `ahead`: by how many bars the reference counts further, once it was found or set
  if (place.ahead === null || !place.byHand) {
    const found = await ask('place', { mine: stretch, theirs: { ...stretch, grid: place.grid, bar: Math.max(1, mine.bar + (place.ahead || 0)) } });
    const grid = found.step ? { ...place.grid, start: place.grid.start + (found.step * 15) / place.grid.bpm } : place.grid;
    place = { ...place, grid, ahead: found.bar - mine.bar, sure: found.fits >= 0.35 };
  }
  place = { ...place, bar: Math.max(1, mine.bar + place.ahead) };
  const groups = new Set(useMixerStore.getState().mixerTracks.map((t) => t.output).filter(Boolean));
  const result = await ask('compare', { mine: stretch, theirs: { ...stretch, grid: place.grid, bar: place.bar }, channels: mine.channels.filter((id) => !groups.has(id)) });
  setState({ place, result });
}

/** The reference is compared from another bar on than the one that was found. */
export async function moveReference(bars) {
  const { place, mine, busy } = getState();
  if (!place || !mine || busy) return;
  setState({ place: { ...place, ahead: Math.max(1 - mine.bar, place.ahead + bars), byHand: true }, busy: { what: 'compare', share: null }, error: null });
  try { await compareNow(); } catch (error) { console.error(error); setState({ error: 'failed' }); } finally { setState({ busy: null }); }
}

export function look(change) { if (!getState().busy) setState(change); }

/** The songs as they can be painted or played: where the same bars lie in each. */
export function sides({ mine, place, result }) {
  const late = (result?.late || 0) / 1000;
  return {
    mine: mine && { grid: { ...mine.grid, start: mine.grid.start + late }, bar: mine.bar, gain: result?.gain || 0, buffer: mine.buffer },
    reference: place?.bar && mine ? { grid: place.grid, bar: place.bar, gain: 0, buffer: place.of } : null,
  };
}
/** Seconds of a stretch of steps, counted from the first bar that is shown, in one of the two. */
export const secondsIn = ({ grid, bar }, from, to) => [secondOf(grid, bar, from), secondOf(grid, bar, to)];
export const stepsOf = (bars) => bars * STEPS;
