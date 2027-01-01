/** The reference song and what was measured of the user's own mix, for as long as the studio is open. */
import { create } from 'zustand';
import { projectFingerprint } from '@/lib/project/changeTracker';
import { AudioContextService } from '@/lib/services/AudioContextService';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { fullestPart, analyse, summarise } from './mixMeasure';
import { compareMix } from './mixCompare';
import { distance, isLimited, movesOf, planEq, planLevel, planWidth, withFix } from './mixFix';

/** Seconds compared: long enough for a few bars, short enough to be one part of a song. */
export const PART = 15;
const LONGEST = 12 * 60;
const KEEP = 4; // takes of the same song: going back and forth with undo costs no time
const TRIES = 4;

/**
 * A take is a stretch of the user's song as it was at one moment: { state, from, to, buffer, mix, before, moves }.
 * before: the take it is compared with, moves: what the correction did, when it is one.
 */
export const useReferenceStore = create(() => ({
  reference: null, // { name, buffer, mix, from }
  mine: null,      // { project, seconds, from, mix, buffer, take, takes }; mix and buffer: the whole song when it was last measured
  busy: null,      // { side: 'reference' | 'mine', share, fixing }
  error: null,     // key of a text
  note: null,      // key of a text: why nothing was corrected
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
  setState({ busy: { side: 'reference', share: null }, error: null, note: null });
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

export const removeReference = () => setState({ reference: null, error: null, note: null });

// --- Takes ---

const near = 0.05;
export const covers = (take, from, seconds) => from >= take.from - near && Math.min(seconds, from + PART) <= take.to + near;
/** What the compared part of a song sounds like. A reference is one take, from its beginning. */
export const partOf = ({ mix, from: start = 0 }, from) => summarise(mix, from - start, Math.min(mix.duration, from - start + PART));
const whole = (state, buffer, mix, before = null) => ({ state, from: 0, to: mix.duration, buffer, mix, before, moves: null });
const keep = (mine, take) => ({ ...mine, take, takes: [take, ...mine.takes.filter((old) => old !== take)].slice(0, KEEP) });

const secondsNow = async () => (await import('@/lib/audio/songPart')).songSeconds(useArrangementStore.getState(), usePlaybackStore.getState().bpm || 120);

/** Measures the user's mix: all of it the first time, then only the part that is compared. */
export async function measureMine() {
  if (getState().busy) return;
  const share = (part) => setState({ busy: { side: 'mine', share: part } });
  share(0);
  setState({ error: null, note: null });
  try {
    const project = openProject(), state = projectFingerprint(), seconds = await secondsNow();
    const { exportManager } = await import('@/lib/audio/AudioExportManager');
    const last = getState().mine, same = last?.project === project ? last : null;
    const before = same && covers(same.take, same.from, same.seconds) ? same.take : null;
    // Another length is another song: then its shape and its fullest part may be elsewhere too
    if (same && Math.abs(same.seconds - seconds) < near && seconds > PART * 1.5) {
      const { from } = same, to = Math.min(seconds, from + PART);
      const buffer = await exportManager.renderSong(share, { part: [from, to] });
      const take = { state, from, to, buffer, mix: await measure(buffer), before, moves: null };
      setState({ mine: keep({ ...same, from: getState().mine.from }, take) });
      return;
    }
    const buffer = await exportManager.renderSong(share), mix = await measure(buffer);
    // The part the user was comparing stays, as long as the song still reaches it
    const from = same && same.from + PART <= mix.duration ? same.from : fullestPart(mix, PART);
    setState({ mine: keep({ project, seconds, from, mix, buffer, takes: [] }, whole(state, buffer, mix, before)) });
  } catch (error) {
    console.error('The mix could not be measured:', error);
    setState({ error: 'renderFailed' });
  } finally {
    setState({ busy: null });
  }
}

/** Whether what is shown no longer describes the open project, or not this part of it. */
export const isOutdated = (mine) => !mine || mine.project !== openProject() || !covers(mine.take, mine.from, mine.seconds) || mine.take.state !== projectFingerprint();

/** After an undo the mix is one that was measured already. @returns whether what is shown is up to date */
export function settle() {
  const { mine } = getState();
  if (!isOutdated(mine)) return true;
  if (!mine || mine.project !== openProject()) return false;
  const state = projectFingerprint(), take = mine.takes.find((one) => one.state === state && covers(one, mine.from, mine.seconds));
  if (take) setState({ mine: { ...mine, take } });
  return Boolean(take);
}

export function choosePart(side, from) {
  const it = getState()[side];
  if (!it) return;
  const next = { ...it, from: Math.max(0, Math.min(it.mix.duration - PART, from)) };
  if (side === 'mine' && !covers(next.take, next.from, next.seconds)) next.take = next.takes.find((take) => covers(take, next.from, next.seconds)) || whole(null, next.buffer, next.mix);
  setState({ [side]: next, note: null });
}

// --- The correction ---

/**
 * Brings the master nearer to the reference. It is planned from the mix without an earlier correction, so pressing it again
 * never adds to it, and tried on the sound first: the project changes only when that is measured to be nearer.
 */
export async function fixMine() {
  const { busy, reference, mine } = getState();
  if (busy || !reference || !mine) return;
  const share = (part) => setState({ busy: { side: 'mine', share: part, fixing: true } });
  share(0);
  setState({ error: null, note: null });
  try {
    const [{ exportManager }, { chains, isSameChain, makeEffect, putChain }, { worksBySound }] = await Promise.all([
      import('@/lib/audio/AudioExportManager'), import('./masterFix'), import('@/lib/audio/songPart')]);
    const state = projectFingerprint(), { own, all } = chains(), { from } = mine, to = Math.min(mine.seconds, from + PART), goal = partOf(reference, reference.from);
    if (!worksBySound(own)) { setState({ note: 'cannotTry' }); return; }
    const through = await exportManager.masterBench([from, to], (part) => share(part * 0.7));
    let tried = 0;
    const hear = async (chain) => {
      const buffer = await through(chain), mix = await measure(buffer);
      share(0.7 + 0.3 * (++tried / (TRIES + 2)));
      return { buffer, mix, sound: summarise(mix), chain };
    };
    const first = await hear(own), limited = isLimited(own);
    if (!compareMix(first.sound, goal).findings.some(({ id }) => id !== 'punch')) { setState({ note: 'near' }); return; }

    const plan = { eq: planEq(first.sound, goal), width: planWidth(first.sound, goal), level: 0, limiter: false };
    let best = null;
    for (let i = 0; i < TRIES; i++) {
      const now = await hear(withFix(own, plan, makeEffect)), far = distance(now.sound, goal);
      if (!best || far < best.far) best = { ...now, far, plan: { ...plan } };
      const level = planLevel(plan.level, first.sound, now.sound, goal, limited);
      // A limiter comes along where nothing holds the tops: when it is turned up, clips, or has higher tops than it had
      const over = !limited && !plan.limiter && (level > 0 || now.sound.peak > 0 || now.sound.peak > Math.max(-1, first.sound.peak));
      if (Math.abs(level - plan.level) < 0.3 && !over) break;
      plan.level = level;
      plan.limiter ||= over;
    }

    if (projectFingerprint() !== state) { setState({ note: 'changed' }); return; }
    const there = all.length === own.length ? first : await hear(all);
    if (isSameChain(all, best.chain)) setState({ note: 'done' });
    else if (best.far > distance(there.sound, goal) - 0.1) { setState({ note: 'noNearer' }); return; }
    else await putChain(best.chain);

    const take = ({ buffer, mix }, of, more) => ({ state: of, from, to, buffer, mix, before: null, moves: null, ...more });
    const before = take(first, all.length === own.length ? state : null);
    setState((now) => ({ mine: keep(keep(now.mine, before), take(best, projectFingerprint(), { before, moves: movesOf(best.plan) })) }));
  } catch (error) {
    console.error('The mix could not be corrected:', error);
    setState({ error: 'fixFailed' });
  } finally {
    setState({ busy: null });
  }
}
