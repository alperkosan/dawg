/**
 * Limiter: how loud can this song get, and where does it break? One control, and it stands where the song can still take it.
 *
 * The window listens to the whole song in the background (lib/audio/effects/limiter/study.js) and says what the engine makes of
 * it. The mixer store is the only source of truth: what the control shows follows from the settings and from what was measured.
 * On a channel the same window cuts notes that stick out, and leaves the channel as loud as it was.
 *
 * Nobody waits for it. While it listens again everything goes on working with what was measured before, and says that it is old;
 * where nothing is measured, yet or at all, the same control counts in dB.
 */
import React, { useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Minus, Power, Repeat, X } from 'lucide-react';
import '@fontsource-variable/archivo/wdth.css';
import '../kit/kit.css';
import './limiter.css';
import { openAutomationMenu } from '@/components/automation/openMenu';
import { WindowFrameContext } from '@/components/layout/WindowFrameContext';
import { loadReference, removeReference, useReferenceStore } from '@/features/mixer/reference/referenceStore';
import { summarise } from '@/features/mixer/reference/mixMeasure';
import { useHeard } from '@/lib/automation/heard';
import { targetOf } from '@/lib/automation/targets';
import { RATE } from '@/lib/audio/effects/limiter/listen';
import { DEFAULTS, FINE, LEAST, MOST, STREAMING, clean, crushed, cutAt, cutTo, evenly, factor, gainFor, hardestBars, isOlder, judge, pointAt, topOf } from '@/lib/audio/effects/limiter/rules';
import { bringBack, canTakeBack, memory, put, step, takeBack } from '@/lib/audio/effects/limiter/steps';
import { studyOf } from '@/lib/audio/effects/limiter/study';
import { useLocale } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';
import { mixerStep } from '@/store/mixerHistory';
import { usePanelsStore } from '@/store/usePanelsStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { usePlugin } from '../kit';
import { PresetMenu } from '../kit/Faceplate';
import { getPlate } from '../kit/plates';
import { U } from '../kit/units';
import { usePlateKeys } from '../kit/usePlateKeys';
import { Listening, beatNow, pause, playFrom } from './Listening';
import { INK, Picture, measures } from './Picture';
import { inWords, tell } from './words';

const FULL = { width: 720, height: 440 };
const SMALL = { width: 330, height: 200 };
const KEY = 'dawg-limiter-small';
const THUMB = 26; // px, the round handle; see limiter.css
const NONE = [];
const LOWEST = MOST + 10; // dB below full scale down to which a channel can be cut: the lowest ceiling, with all the gain
const remembered = () => { try { return window.localStorage.getItem(KEY) === '1'; } catch { return false; } };
const calmly = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const round = (v) => Math.round(v * 100) / 100;

/** The dials of the engine that can be heard. `most`, `least` and `log` as they turn. */
const DIALS = {
  ceiling: { label: 'Ceiling', least: -3, most: 0, by: 0.1, unit: U.db }, truePeak: { label: 'True peak' }, attack: { label: 'Attack', least: 0.1, most: 10, log: true, unit: U.ms },
  hold: { label: 'Hold', least: 1, most: 40, by: 1, unit: U.ms }, release: { label: 'Release', least: 20, most: 1000, log: true, unit: U.ms },
};
const toPlace = ({ least, most, log }, v) => clamp(log ? Math.log(v / least) / Math.log(most / least) : (v - least) / (most - least), 0, 1);
const toValue = ({ least, most, log, by }, place) => (log ? least * (most / least) ** place : Math.round((least + place * (most - least)) / by) * by);

/** Where the bars of a measured song begin, with its end */
const endsOf = ({ bars, length }) => [...bars.map((bar) => bar.at), Math.min(length, bars.at(-1).at + (bars.at(-1).at - (bars.at(-2)?.at ?? 0)))];
const twoBars = (it, first) => { const ends = endsOf(it); return { from: ends[first], to: ends[Math.min(ends.length - 1, first + 2)], first: it.bars[first].no, of: it.before }; };

function useStudy(at) {
  const study = useMemo(() => studyOf(at), [at]), [, refresh] = useReducer((n) => n + 1, 0);
  useEffect(() => study.watch(refresh), [study]);
  return study;
}

export default function LimiterUI(props) {
  const { effect, effectNode, trackId, definition } = props, { t, locale } = useLocale(), frame = useContext(WindowFrameContext);
  // The node plays by itself what the project says
  const p = usePlugin({ ...props, effectNode: undefined }), num = useMemo(() => inWords(locale), [locale]);
  const at = useMemo(() => [trackId, effect.id], [trackId, effect.id]), study = useStudy(at), { status } = study;
  const root = useRef(null), box = useRef(null), canvas = useRef(null), over = useRef(null), picture = useRef(null), ears = useRef(null);
  const [plain, setPlain] = useState(false), [compared, setCompared] = useState(false); // the clean song is heard; both are turned down to fit
  const [loop, setLoop] = useState(null), [close, setClose] = useState(null); // two bars from near: { from, to, first }, and how they look
  const [details, setDetails] = useState(false), [menu, setMenu] = useState(null), [size, setSize] = useState('mid'), [narrow, setNarrow] = useState(false), [area, setArea] = useState({ width: 0, height: 0 });
  const [tip, setTip] = useState(null), [rise, setRise] = useState(1), [, refresh] = useReducer((n) => n + 1, 0);
  const track = useMixerStore((s) => s.mixerTracks.find((x) => x.id === trackId)), playing = usePlaybackStore((s) => s.isPlaying);
  const reference = useReferenceStore((s) => s.reference), referring = useReferenceStore((s) => s.busy), badFile = useReferenceStore((s) => s.error);
  const notes = trackId !== 'master', small = size === 'small', settings = useMemo(() => clean(effect.settings), [effect.settings]), older = isOlder(settings);
  // While the control is held it keeps the scale it was taken with
  const [held, setHeld] = useState(null), ready = status.state === 'ready', shown = ready ? status : status.old || null, seen = held ? held.seen : shown, live = Boolean(seen) && !p.bypass;
  const waiting = status.state === 'listening', stale = waiting && Boolean(seen), blank = ['empty', 'short', 'long', 'quiet', 'failed'].includes(status.state) ? status.state : null, bare = blank === 'empty' && effect.settings?.placed === false;

  // ---- what was measured, at the place where it stands
  const axis = notes ? 'level' : 'gain', place = notes ? cutAt(settings) : settings.gain;
  const still = useMemo(() => (seen ? pointAt(seen.points, axis, place) : null), [seen, axis, place]);
  const moved = seen?.moves, point = moved && seen.moved ? seen.moved : still;
  const advice = seen?.advice || null, best = !seen ? null : notes ? advice?.level ?? null : advice.gain;
  const other = !notes && reference ? summarise(reference.mix).lufs : null;
  const within = loop && [loop.from, loop.to], outside = seen?.outside;
  const said = useMemo(() => (live && point ? judge({ notes, settings, point, before: seen.before, advice, hits: seen.hits, peaks: seen.peaks, plain, other, moved, within, more: seen.channel, outside: outside || {} }) : null),
    [live, point, notes, settings, seen, advice, plain, other, moved, loop, outside]); // eslint-disable-line react-hooks/exhaustive-deps
  const nameOf = (type) => (type === 'Maximizer' ? 'Maximizer' : getPlate(type).name), words = said && tell(said, { t, num, name: nameOf });
  const even = useMemo(() => (seen && point ? evenly({ notes, point, before: seen.before, volume: seen.outside?.volume || 0 }) : null), [seen, point, notes]);

  // ---- changes. A drag is one step, from where it began
  const [renewing, setRenewing] = useState(null), unfinished = useRef(null); // on the way to new settings: what stood before
  const grab = useRef(null), later = useRef(0);
  const settle = useCallback(() => { clearTimeout(later.current); const { current: before } = grab; grab.current = null; if (before && step(at, before)) refresh(); }, [at]);
  const change = useCallback((values) => { grab.current ||= unfinished.current || memory(at); unfinished.current = null; setRenewing(null); setPlain(false); setCompared(false); put(at, { ...values, placed: true }, { clearPreset: true }); }, [at]);
  const once = useCallback((values) => { settle(); change(values); settle(); }, [change, settle]);
  const soon = useCallback(() => { clearTimeout(later.current); later.current = setTimeout(settle, 600); }, [settle]); // presses of a key in a row
  useEffect(() => () => settle(), [settle]);
  const toBest = useCallback(() => { if (best !== null) once(notes ? cutTo(clean(memory(at)?.settings), best) : { gain: best }); }, [at, best, notes, once]);
  /** To the ways of today, and to the place that belongs to them: measured first, so that it is one step */
  unfinished.current = renewing;
  const goBack = useCallback(() => { const { current: old } = unfinished; unfinished.current = null; if (old) put(at, old.settings, old.presetId === undefined ? { clearPreset: true } : { presetId: old.presetId, presetName: old.presetName }); }, [at]);
  useEffect(() => goBack, [goBack]); // closed before it was done
  const renew = () => {
    settle();
    const today = { ...Object.fromEntries(Object.keys(DEFAULTS).filter((key) => !['gain', 'outputTrim', 'placed'].includes(key)).map((key) => [key, DEFAULTS[key]])), ceiling: notes || settings.ceiling >= DIALS.ceiling.least ? settings.ceiling : DEFAULTS.ceiling, transientPreserve: 0, dither: 0, ...(!notes && { outputTrim: 0 }) };
    if (blank) { once(today); return; } // nothing can say where it should stand: it stays
    setRenewing(memory(at));
    put(at, { ...today, placed: false }, { clearPreset: true });
  };
  useEffect(() => {
    study.onPlace = (values) => { put(at, { ...values, placed: true }); if (renewing) { step(at, renewing); setRenewing(null); } if (!calmly() && Object.keys(values).length) setRise(0); refresh(); };
    return () => { study.onPlace = null; };
  }, [study, at, renewing]);
  // Asked for, but the song cannot be heard: nothing stays half done
  useEffect(() => { if (renewing && blank) { goBack(); setRenewing(null); } }, [renewing, blank, goBack]);
  // The control goes away under the hand
  useEffect(() => { if (blank) { settle(); setHeld(null); } }, [blank, settle]);
  const loadPreset = (preset) => { settle(); const before = memory(at); p.loadPreset(preset); step(at, before); refresh(); };

  // ---- only listened to
  useEffect(() => {
    const own = ears.current = new Listening(effectNode);
    return () => own.end();
  }, [effectNode]);
  const possible = live && Boolean(even), comparing = compared && possible;
  useEffect(() => { ears.current?.compare(plain && possible, comparing ? even : null); }, [plain, possible, comparing, even, effectNode]);
  useEffect(() => { if (!possible) { setPlain(false); setCompared(false); } }, [possible]);
  const hear = (clean_) => { setPlain(clean_); if (clean_) setCompared(true); };
  const asked = useRef(0);
  const endLoop = useCallback(() => { asked.current++; ears.current?.stop(); setLoop(null); setClose(null); }, []);
  useEffect(() => { if (!live) endLoop(); }, [live, endLoop]);
  const wasPlaying = useRef(playing);
  useEffect(() => { if (playing && !wasPlaying.current && loop) endLoop(); wasPlaying.current = playing; }, [playing, loop, endLoop]); // the song takes over
  const repeat = async () => {
    if (loop) { endLoop(); return; }
    const next = twoBars(seen, hardestBars(point, seen.hits, endsOf(seen))), ticket = ++asked.current;
    setLoop(next);
    await pause();
    const sound = await study.passage(next.from, next.to).catch(() => null);
    if (ticket !== asked.current) return;
    if (!sound) { endLoop(); return; }
    ears.current?.start(sound);
    picture.current?.wake();
  };
  // The song was listened to again: the same two bars go on as they are now
  useEffect(() => {
    if (!loop || !ready || loop.of === status.before) return;
    if (loop.first > status.bars.length) { endLoop(); return; }
    const next = twoBars(status, loop.first - 1), ticket = ++asked.current;
    setLoop(next);
    study.passage(next.from, next.to).catch(() => null).then((sound) => {
      if (ticket !== asked.current) return;
      const { current: own } = ears;
      if (sound) own?.start(sound, own.place === null ? 0 : own.place / own.playing.seconds); else endLoop();
    });
  }, [loop, ready, status, study, endLoop]);
  const nearKey = loop && JSON.stringify([loop.from, loop.to, settings, ready]);
  useEffect(() => {
    if (!loop) return undefined;
    let gone = false;
    const timer = setTimeout(() => study.near(loop.from, loop.to, settings).then((view) => { if (!gone && view) setClose({ ...view, from: loop.from }); }).catch(() => {}), 25);
    return () => { gone = true; clearTimeout(timer); };
  }, [nearKey, study]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- the picture
  const line = seen?.line, song = seen?.song;
  const heardAt = useRef(null);
  heardAt.current = () => {
    const { current: own } = ears;
    if (loop) return own?.place == null ? null : loop.from + own.place * RATE;
    if (!song) return null;
    const beat = beatNow(), { playbackMode } = usePlaybackStore.getState();
    if (beat === null || (playbackMode === 'song') !== (line === 'song')) return null;
    return song.map.secondsBetween(0, line === 'song' ? beat : beat % song.beats) * RATE;
  };
  useEffect(() => { const own = picture.current = new Picture(canvas.current, over.current, () => heardAt.current()); return () => own.dispose(); }, []);
  useEffect(() => { picture.current.wake(); }, [playing, loop]);
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      const { offsetWidth: w, offsetHeight: h } = root.current || {};
      if (!w) return;
      setSize(w < 560 || h < 340 ? 'small' : w >= 960 && h >= 560 ? 'large' : 'mid');
      setNarrow(w < 700);
      const { clientWidth: width, clientHeight: height } = box.current;
      setArea({ width, height });
      if (width) picture.current.resize(width, height);
    });
    observer.observe(root.current);
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  // Once the song rises to where it was put
  useEffect(() => {
    if (rise >= 1) return undefined;
    let from = null, next = requestAnimationFrame(function lift(time) { from ??= time; const part = clamp((time - from - 150) / 900, 0, 1); setRise(1 - (1 - part) ** 3); if (part < 1) next = requestAnimationFrame(lift); });
    return () => cancelAnimationFrame(next);
  }, [rise === 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const arriving = seen?.before || status.before || null, near = loop && close?.from === loop.from ? close : null, top = arriving ? factor(arriving.peak) : 1, level = notes ? factor(place) : factor(settings.ceiling), harmed = said?.mark === 'crushed';
  // A setting that lifts the result shows in the picture as if it had not: the ceiling stays in its place
  const lift = notes ? factor(-(topOf(settings) - place)) : factor(-(topOf(settings) - settings.ceiling));
  const scene = useMemo(() => {
    const lifted = (list) => (list && Math.abs(lift - 1) > 1e-4 ? list.map((v) => v * lift) : list), common = { size, notes, ceiling: seen || !notes ? level : null, top, bars: seen?.bars || NONE, plain, even: even ? factor(even.gain) * lift : 1, harmed, rise, words: { hit: (kind, lost, cut, crushed) => (cut ? `${t(`limiter.one.${kind}`)} −${num(lost)} dB` : crushed ? t('limiter.hitCrushed', { kind: t(`limiter.one.${kind}`), lost: num(lost) }) : `${t(`limiter.one.${kind}`)} ✓`) } };
    if (near) return { ...common, near: true, from: loop.from, to: loop.to, was: near.arriving, now: lifted(near.tops), cut: near.cut, hits: seen.hits, lost: point.lost };
    return { ...common, from: 0, to: arriving?.length || 1, was: arriving?.tops, now: point && lifted(point.tops), cut: point?.cut, hits: seen?.hits, lost: point?.lost };
  }, [size, notes, seen, level, top, plain, even, harmed, rise, near, loop, arriving, point, lift, t, num]);
  useEffect(() => { picture.current.show(scene); }, [scene]);
  const m = measures(area.height, { size, notes, top, ceiling: scene.ceiling ?? 1 });

  const spot = (e) => { const r = box.current.getBoundingClientRect(); return scene.from + clamp((e.clientX - r.left) / r.width, 0, 1) * (scene.to - scene.from); };
  const barAt = (sample) => seen.bars.findLast((bar) => bar.at <= sample + 2) || seen.bars[0];
  const point_ = (e) => {
    if (!seen || !point || !e.isPrimary) return;
    const sample = spot(e), bar = barAt(sample), reach = (6 * (scene.to - scene.from)) / area.width;
    let best_ = -1;
    seen.hits.forEach(({ at: a }, i) => { if (Math.abs(a - sample) < reach && (best_ < 0 || point.lost[i] > point.lost[best_])) best_ = i; });
    const lost = best_ < 0 || plain ? 0 : point.lost[best_], told = lost > (notes ? 0.5 : 2.1);
    setTip({ x: clamp(e.clientX - box.current.getBoundingClientRect().left, 60, area.width - 60), text: `${t('limiter.bar', { bar: bar.no })}${told ? `: ${t(notes ? 'limiter.hitCut' : 'limiter.hitCrushed', { kind: t(`limiter.one.${seen.hits[best_].kind}`), lost: num(lost) })}` : ''}` });
  };
  const playAt = (beat) => { endLoop(); playFrom(line, beat); };
  const onSpot = (e) => { if (!seen) return; const sample = spot(e), bar = barAt(sample), near_ = loop ? [bar.at, ...bar.beats].findLastIndex((b) => b <= sample + 2) : 0; playAt(bar.beat + Math.max(0, near_)); };
  const onPictureKey = (e) => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!seen || e.ctrlKey || e.metaKey || e.altKey || (!by && e.key !== 'Enter')) return;
    e.preventDefault(); e.stopPropagation();
    const here = barAt(heardAt.current() ?? 0), next = seen.bars[clamp(here.no - 1 + (by || 0), 0, seen.bars.length - 1)];
    playAt(next.beat);
  };

  // ---- the control. From where the song arrives to far too much; on a channel from its top down
  // With nothing measured it counts in dB: how far the song is turned up, or how low the ceiling comes down
  const ends = seen ? [seen.points[0][axis], seen.points.at(-1)[axis]] : notes ? [0, -LOWEST] : [-LEAST, -MOST], byLoudness = !notes && seen;
  const loudness = (gain) => pointAt(seen.points, 'gain', gain).loudness, low = byLoudness ? seen.points[0].loudness : -ends[0], high = byLoudness ? seen.points.at(-1).loudness : -ends[1];
  const heardGain = useHeard(notes ? null : targetOf(p.place('gain'), { label: 'Gain', min: LEAST, max: MOST, unit: U.db }), settings.gain);
  const here = notes ? -place : seen ? loudness(heardGain) : heardGain, home = best === null || !seen ? null : notes ? -best : advice.loudness, part = (v) => clamp((v - low) / (high - low || 1), 0, 1), left = (v) => `calc(${THUMB / 2}px + (100% - ${THUMB}px) * ${part(v).toFixed(4)})`;
  const slide = (value) => { const snap = home !== null && !byKey.current && Math.abs(value - home) < 0.012 * (high - low); change(notes ? cutTo(settings, round(snap ? best : -value)) : { gain: snap ? best : seen ? gainFor(seen.points, value) : round(value) }); };
  const byKey = useRef(false), stream = seen && !notes && low < STREAMING - 0.3 && high > STREAMING;
  const otherAt = other !== null && seen ? part(other) : null, away = other !== null && other > high, beside = otherAt !== null && home !== null && Math.abs(otherAt - part(home)) * area.width < 62;
  const gainTarget = notes ? targetOf(p.place('ceiling'), { label: 'Ceiling', min: -10, max: 0, unit: U.db }) : targetOf(p.place('gain'), { label: 'Gain', min: LEAST, max: MOST, unit: U.db });

  const files = useRef(null), refer = () => { if (reference) removeReference(); else files.current?.click(); };
  const toChannel = () => { const { setActiveChannelId } = useMixerStore.getState(); setActiveChannelId(seen.channel.id); usePanelsStore.getState().openPanel('mixer'); };
  const flip = (id) => { study.setOff(id); mixerStep({ what: 'fxPower', id: trackId }, () => useMixerStore.getState().handleMixerEffectToggle(trackId, id)); };
  const doings = { back: toBest, there: toBest, other: () => once({ gain: gainFor(seen.points, other) }), channel: toChannel, faderZero: () => mixerStep({ what: 'volume', id: 'master' }, () => useMixerStore.getState().handleMixerParamChange('master', 'volume', 0)), behindOff: () => flip(outside.next.id), behindOn: () => flip(outside.next.id) };

  // ---- small and large
  const panelId = `effect-${effect.id}`;
  const resizeTo = useCallback((on) => {
    const { panels, updatePanelState } = usePanelsStore.getState(), panel = panels[panelId];
    try { window.localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* it opens large next time */ }
    if (panel) updatePanelState(panelId, on ? { fullSize: panel.size && panel.size.width > 500 ? panel.size : null, size: SMALL } : { size: panel.fullSize || FULL });
  }, [panelId]);
  useEffect(() => { const panel = usePanelsStore.getState().panels[panelId]; if (panel && !panel.size && remembered()) resizeTo(true); }, [panelId, resizeTo]);
  useEffect(() => { if (small) setDetails(false); }, [small]);

  // ---- keys
  const back = { undo: () => { settle(); setPlain(false); if (renewing) { goBack(); setRenewing(null); } else takeBack(effect.id); refresh(); }, redo: () => { settle(); setPlain(false); bringBack(effect.id); refresh(); } };
  const onEscape = () => { if (menu) return false; if (loop) endLoop(); else if (details) setDetails(false); else frame?.onClose(); return true; };
  usePlateKeys(root, back, { onEscape });
  // Of a slider the shortcuts of the studio hear nothing
  const inInput = (e) => {
    if (e.target.tagName !== 'INPUT') return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onEscape(); } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.stopPropagation(); back[e.shiftKey ? 'redo' : 'undo'](); }
  };
  const slider = { onPointerUp: settle, onPointerCancel: settle, onBlur: settle, onKeyUp: soon, onPointerDown: () => { byKey.current = false; }, onKeyDown: () => { byKey.current = true; } }, letGo = () => { settle(); setHeld(null); };
  const way = { ...slider, onPointerDown: () => { byKey.current = false; setHeld({ seen: shown }); }, onPointerUp: letGo, onPointerCancel: letGo, onBlur: letGo };

  // ---- words
  const percent = Math.round(100 * (status.share || 0));
  const channel = track?.name || trackId, why = notes ? t('limiter.whyChannel', { channel }) : seen && still && still.loudness - seen.before.loudness < 0.5 ? t('limiter.whyHold') : t('limiter.why');
  const label = p.bypass ? ['', t('limiter.mark.off')] : words ? [words.mark, words.label] : waiting ? ['', t('limiter.mark.listening')] : ['', ''];
  const main = p.bypass ? t('limiter.off') : words ? (small ? words.short : words.main) : waiting ? t(small ? 'limiter.listeningShort' : 'limiter.listening') : '';
  const own = older && live && !plain && !['watch'].includes(said?.mark), more = p.bypass ? '' : stale ? t(status.same ? 'limiter.oldSettings' : 'limiter.oldSong', { percent }) : waiting ? t(effect.settings?.placed === false ? 'limiter.byHand' : 'limiter.byHandStays') : own ? t('limiter.older') : words?.more, action = p.bypass ? null : own ? { does: renew, says: t('limiter.renew') } : words?.go ? { does: doings[words.go], says: words.goes, strong: !stale && ['back', 'behindOff', 'faderZero'].includes(words.go), home: ['back', 'there'].includes(words.go) } : null;
  const changed = FINE.filter((key) => !(notes && key === 'ceiling') && Math.abs(settings[key] - DEFAULTS[key]) > 1e-6), crushedSeen = !notes && !plain && seen && point && crushed(point, seen.hits, within).length > 0, legend = plain ? [[INK.clean, t(notes ? 'limiter.legend.plain' : 'limiter.legend.plainEven')]] : notes ? [[INK.now, t('limiter.legend.left')], [harmed ? INK.crushed : INK.cut, t('limiter.legend.cut')]] : [[INK.was, t('limiter.legend.was')], ...(point && point.loudness - seen.before.loudness >= 0.5 ? [[INK.now, t('limiter.legend.now')]] : []), [INK.cut, t('limiter.legend.cut')], ...(crushedSeen ? [[INK.crushed, t(loop ? 'limiter.legend.crushedNear' : 'limiter.legend.crushed')]] : [])];
  const roof = notes ? topOf({ ...settings }) - (topOf(settings) - place) : topOf(settings), roofSays = plain ? 'limiter.roof.plain' : said?.say === 'fader' ? 'limiter.roof.fader' : said?.say === 'behind' ? 'limiter.roof.behind' : 'limiter.roof.holds';

  return (
    <div ref={root} className="limiter" data-size={size} data-narrow={narrow || undefined} data-off={p.bypass || undefined} data-state={status.state} data-type={definition.type} tabIndex={-1} role="group" aria-label={notes ? `Limiter: ${channel}` : 'Limiter'} onKeyDown={inInput}>
      <header className="fp-drag" onDoubleClick={(e) => { if (!e.target.closest('.fp-nodrag')) frame?.onMaximize(); }}>
        <button type="button" className="limiter-icon fp-nodrag" aria-pressed={!p.bypass} title={t(p.bypass ? 'plate.on' : 'plate.bypass')} onClick={p.toggleBypass}><Power size={15} strokeWidth={2.2} /></button>
        <h2>Limiter</h2>
        <p className="limiter-why">{why}</p>
        {(renewing || (canTakeBack(effect.id) && !action?.home)) && <button type="button" className="limiter-undo fp-nodrag" title={t('limiter.undoHint')} onClick={back.undo}>{t('plate.undo')}</button>}
        <button type="button" className="limiter-icon fp-nodrag" title={t(small ? 'limiter.large' : 'limiter.small')} onClick={() => resizeTo(!small)}><Minus size={16} /></button>
        {frame && <button type="button" className="limiter-icon fp-nodrag" title={t('plate.close')} onClick={frame.onClose}><X size={16} /></button>}
      </header>

      <div ref={box} className="limiter-song fp-nodrag" role="group" tabIndex={seen ? 0 : -1} aria-label={t('limiter.song')} data-old={stale || undefined} onClick={onSpot} onKeyDown={onPictureKey} onPointerMove={point_} onPointerLeave={() => setTip(null)}>
        <canvas ref={canvas} aria-hidden="true" /><canvas ref={over} aria-hidden="true" />
        {seen && <p className="limiter-roof" style={notes ? { top: Math.round(m.ceiling) } : undefined}>{t('limiter.roof', { level: num(roof) })}{!notes && !small && <small>{t(roofSays)}</small>}</p>}
        {seen && !small && <ul className="limiter-legend" aria-hidden="true">{legend.map(([ink, text]) => <li key={text}><i style={{ background: ink }} />{text}</li>)}</ul>}
        {tip && seen && !small && <p className="limiter-tip" style={{ left: tip.x }}>{tip.text}</p>}
        {waiting && <p className="limiter-share" role="status">{t(!seen ? 'limiter.hears' : small ? 'limiter.renewing' : status.same ? 'limiter.measuring' : 'limiter.again', { percent })}</p>}
        {blank && (
          <div className="limiter-blank" role="status">
            <b>{t(`limiter.blank.${blank}${notes && blank === 'empty' ? 'Channel' : ''}`)}</b><p>{t(`limiter.blank.${blank}${notes && blank === 'empty' ? 'Channel' : ''}.why`, { peak: num(status.before?.truePeak ?? 0, 0), channel })}</p>
            {blank === 'failed' && <button type="button" className="limiter-do" onClick={() => study.retry()}>{t('limiter.retry')}</button>}
            {blank === 'quiet' && <button type="button" className="limiter-do" onClick={() => usePanelsStore.getState().openPanel('mixer')}>{t('limiter.openMixer')}</button>}
          </div>
        )}
      </div>

      {!bare && (
        <div className="limiter-way fp-nodrag" data-old={stale || undefined}>
          <label htmlFor={`${panelId}-way`}>{t(notes ? 'limiter.howMuch' : seen ? 'limiter.howLoud' : 'limiter.howFar')}</label>
          {!notes && seen && <button type="button" className="limiter-refer" disabled={Boolean(referring)} onClick={refer} title={reference ? reference.name : t('limiter.referHint')}>{referring?.side === 'reference' ? t('limiter.referring') : badFile && !reference ? t('limiter.badFile') : t(reference ? 'limiter.unrefer' : 'limiter.refer')}</button>}
          {seen ? !notes && <output htmlFor={`${panelId}-way`} title={t('limiter.streaming')}>{num(moved && seen.moved && !playing ? seen.moved.loudness : here)} LUFS</output> : <output htmlFor={`${panelId}-way`}>{notes ? t('limiter.roof', { level: num(place) }) : `${here > 0.04 ? '+' : ''}${num(here)} dB`}</output>}
          {!notes && seen && <div className="limiter-above">{stream && <span style={{ left: left(STREAMING) }}>{t('limiter.enough')}</span>}</div>}
          <div className="limiter-rail" style={{ '--from': stream ? left(home === null ? STREAMING : Math.min(STREAMING, home)) : '0px', '--to': home === null ? '100%' : left(home) }} onContextMenu={(e) => openAutomationMenu(e, gainTarget, notes ? settings.ceiling : settings.gain)}>
            <i className="limiter-track" />{stream && <i className="limiter-notch" style={{ left: left(STREAMING) }} />}
            <input id={`${panelId}-way`} type="range" min={round(low)} max={round(high)} step="0.05" value={round(here)} disabled={p.bypass}
              aria-valuetext={notes || seen ? `${notes ? t('limiter.roof', { level: num(place) }) : `${num(here)} LUFS`}. ${words?.label || ''}. ${words?.main || ''}` : `${num(here)} dB`} onChange={(e) => slide(Number(e.target.value))} onDoubleClick={toBest} {...way} />
          </div>
          <div className="limiter-under">
            {!seen && <><span>{notes ? '0' : num(LEAST, 0)} dB</span>{!notes && <button type="button" style={{ left: left(0) }} disabled={p.bypass} onClick={() => once({ gain: 0 })}>{t('limiter.asItCame')}</button>}<span>{notes ? num(-LOWEST, 0) : `+${num(MOST, 0)}`} dB</span></>}
            {seen && !(otherAt !== null && otherAt * area.width < 120) && <span>{t('limiter.asItCame')}</span>}
            {home !== null && <button type="button" style={{ left: left(home) }} disabled={!live} title={t('limiter.bestHint')} onClick={toBest}>{t(stale ? 'limiter.bestOld' : 'limiter.best')}</button>}
            {otherAt !== null && <span className="limiter-other" data-far={away || undefined} data-side={beside && !away ? (otherAt >= part(home) ? 'right' : 'left') : undefined} style={away ? undefined : { left: left(other) }}>{t(away ? 'limiter.otherFar' : 'limiter.other')}</span>}
            {seen && !(otherAt !== null && (1 - otherAt) * area.width < (beside ? 175 : 110)) && <span className="limiter-far">{t('limiter.tooMuch')}</span>}
          </div>
          <input ref={files} type="file" accept="audio/*" hidden onChange={(e) => { if (e.target.files?.[0]) loadReference(e.target.files[0]); e.target.value = ''; }} />
        </div>
      )}

      {(details || blank) && !small && !bare ? (
        <div className="limiter-fine fp-nodrag" role="group" aria-label={t('limiter.details')}>
          <div className="limiter-fine-top"><b>{older ? t('limiter.fineOlder') : changed.length ? t('limiter.fineSome', { count: changed.length }) : t('limiter.fineNone')}</b>
            <button type="button" className="limiter-link" onClick={(e) => setMenu(menu ? null : e.currentTarget)}>{t('limiter.saved')}</button>
            {(older || changed.length > 1) && <button type="button" className="limiter-do" onClick={older ? renew : () => once(Object.fromEntries(changed.map((key) => [key, DEFAULTS[key]])))}>{t(older ? 'limiter.renew' : 'limiter.fineAll')}</button>}</div>
          {FINE.filter((key) => !(notes && key === 'ceiling')).map((key) => <Dial key={key} {...{ name: key, p, settings, t, num, change, once, settle, slider, older }} />)}
        </div>
      ) : !blank && (
        <div className="limiter-says">
          <b data-mark={label[0] || undefined} data-old={stale || undefined}>{label[1]}</b>
          <div><p aria-live="polite">{main}</p>{more && !small && <p>{more}</p>}</div>
          {action && !small && <button type="button" className="limiter-do fp-nodrag" data-strong={action.strong || undefined} onClick={action.does}>{action.says}</button>}
        </div>
      )}

      {!blank && (
        <div className="limiter-hear fp-nodrag" role="group" aria-label={t('limiter.hear')}>
          <b>{t('limiter.hear')}</b>
          <div role="radiogroup" aria-label={t('limiter.hearBoth')} onKeyDown={(e) => { if (e.key.startsWith('Arrow')) { e.preventDefault(); e.stopPropagation(); hear(!plain); } }}>
            {[true, false].map((on) => <button key={String(on)} type="button" role="radio" aria-checked={plain === on} tabIndex={plain === on ? 0 : -1} disabled={!possible} onClick={() => hear(on)}>{t(on ? 'limiter.without' : 'limiter.with')}</button>)}
          </div>
          <span>{comparing && even.trim < -0.5 ? t('limiter.evenDown', { trim: num(-even.trim) }) : t('limiter.even')}</span>
          <button type="button" className="limiter-loop" aria-pressed={Boolean(loop)} disabled={!loop && !(live && study.canRepeat)} onClick={repeat}><Repeat size={15} />{t(loop ? 'limiter.wholeSong' : small ? 'limiter.hardestShort' : 'limiter.hardest')}</button>
          {!small && <button type="button" className="limiter-link limiter-more" aria-expanded={details} onClick={() => setDetails(!details)}>{t(details ? 'limiter.lessDetails' : 'limiter.details')}</button>}
        </div>
      )}

      {menu && <PresetMenu p={{ ...p, loadPreset }} anchor={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

function Dial({ name, p, settings, t, num, change, once, settle, slider, older }) {
  const dial = DIALS[name], onOff = name === 'truePeak', target = onOff ? null : targetOf(p.place(name), { label: dial.label, min: dial.least, max: dial.most, unit: dial.unit, ...(dial.log && { curve: 'log' }) }), value = useHeard(target, settings[name]);
  const own = Math.abs(settings[name] - DEFAULTS[name]) > 1e-6, id = `limiter-${p.effect.id}-${name}`, shown = onOff ? t(value >= 0.5 ? 'limiter.on' : 'limiter.offState') : dial.unit === U.db ? `${num(value)} dB` : `${num(value, value < 10 ? 1 : 0)} ms`, place = onOff ? 0 : toPlace(dial, Math.max(dial.least, value));
  return (
    <div className="limiter-dial" data-own={own || undefined} onContextMenu={target ? (e) => openAutomationMenu(e, target, settings[name]) : undefined}>
      <label htmlFor={id}>{dial.label}</label>
      {onOff ? <button id={id} type="button" role="switch" aria-checked={value >= 0.5} onClick={() => once({ truePeak: value >= 0.5 ? 0 : 1 })} />
        : <input id={id} type="range" min="0" max="1" step="0.005" value={place} aria-valuetext={shown} style={{ '--at': place }} onChange={(e) => change({ [name]: Math.round(toValue(dial, Number(e.target.value)) * 1000) / 1000 })} {...slider} onPointerUp={settle} />}
      <output htmlFor={id}>{shown}</output><small>{t(`limiter.does.${name}`)}</small>
      <button type="button" className="limiter-auto" disabled={!own || older} aria-label={t('limiter.autoOf', { name: dial.label })} onClick={() => once({ [name]: DEFAULTS[name] })}>{t('limiter.auto')}</button>
    </div>
  );
}
