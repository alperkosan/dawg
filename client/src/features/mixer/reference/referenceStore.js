/** The reference song and the last measurement of the user's own mix, for as long as the studio is open. */
import { create } from 'zustand';
import { projectFingerprint } from '@/lib/project/changeTracker';
import { AudioContextService } from '@/lib/services/AudioContextService';
import { fullestPart, analyse } from './mixMeasure';

/** Seconds compared: long enough for a few bars, short enough to be one part of a song. */
export const PART = 15;
const LONGEST = 12 * 60;

export const useReferenceStore = create(() => ({
  reference: null, // { name, buffer, mix, from }
  mine: null,      // { project, state, buffer, mix, from }
  before: null,    // the measurement of the same project before `mine`
  busy: null,      // { side: 'reference' | 'mine', share }
  error: null,     // key of a text
}));
const { setState, getState } = useReferenceStore;

const openProject = () => new URLSearchParams(window.location.search).get('project');

/** Measured in a worker, so that the studio keeps moving. */
function measure(buffer) {
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i).slice());
  if (typeof Worker === 'undefined') return Promise.resolve(analyse(channels, buffer.sampleRate));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./measure.worker.js', import.meta.url), { type: 'module' });
    const done = (settle) => (value) => { worker.terminate(); settle(value); };
    worker.onmessage = done(({ data }) => resolve(data));
    worker.onerror = done((event) => reject(new Error(event.message || 'Measuring failed')));
    worker.postMessage({ channels, rate: buffer.sampleRate }, channels.map((c) => c.buffer));
  });
}

export async function loadReference(file) {
  if (getState().busy) return;
  setState({ busy: { side: 'reference', share: null }, error: null });
  try {
    const data = await file.arrayBuffer();
    const buffer = await AudioContextService.getAudioContext().decodeAudioData(data).catch(() => null);
    if (!buffer) { setState({ error: 'unreadable' }); return; }
    if (buffer.duration > LONGEST) { setState({ error: 'tooLong' }); return; }
    const mix = await measure(buffer);
    setState({ reference: { name: file.name.replace(/\.[^.]+$/, ''), buffer, mix, from: fullestPart(mix, PART) } });
  } catch (error) {
    console.error('Reference could not be measured:', error);
    setState({ error: 'failed' });
  } finally {
    setState({ busy: null });
  }
}

export const removeReference = () => setState({ reference: null, error: null });

export async function measureMine() {
  if (getState().busy) return;
  setState({ busy: { side: 'mine', share: 0 }, error: null });
  try {
    const project = openProject();
    const state = projectFingerprint();
    const { exportManager } = await import('@/lib/audio/AudioExportManager');
    const buffer = await exportManager.renderSong((share) => setState({ busy: { side: 'mine', share } }));
    const mix = await measure(buffer);
    const last = getState().mine;
    const same = last?.project === project ? last : null;
    // The part the user was comparing stays, as long as the song still reaches it
    const from = same && same.from + PART <= mix.duration ? same.from : fullestPart(mix, PART);
    setState({ mine: { project, state, buffer, mix, from }, before: same });
  } catch (error) {
    console.error('The mix could not be measured:', error);
    setState({ error: 'renderFailed' });
  } finally {
    setState({ busy: null });
  }
}

/** Whether the measurement no longer describes the open project. */
export const isOutdated = (mine) => !mine || mine.project !== openProject() || mine.state !== projectFingerprint();

export function choosePart(side, from) {
  const it = getState()[side];
  if (it) setState({ [side]: { ...it, from: Math.max(0, Math.min(it.mix.duration - PART, from)) } });
}
