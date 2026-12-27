/**
 * Transient: a hit of this channel, held at both ends. Its front is pulled up (harder) or down (softer), its tail in (shorter) or
 * out (longer); the settings that bring it there are found by the window.
 *
 * It listens to a stretch of the song in the background (lib/audio/effects/transient/study.js) and shows what the engine makes of
 * it. The mixer store is the only source of truth, and opening the window changes nothing. Where the notes tell which drum is
 * hit, every sound has a tab and settings of its own; in a recording one hit is looked at and all of them are set.
 */
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Minus, MoveHorizontal, MoveVertical, Power, X } from 'lucide-react';
import '@fontsource-variable/archivo/wdth.css';
import '../kit/kit.css';
import './transient.css';
import { openAutomationMenu } from '@/components/automation/openMenu';
import { WindowFrameContext } from '@/components/layout/WindowFrameContext';
import { useHeard } from '@/lib/automation/heard';
import { laneValueAt } from '@/lib/automation/songAutomation';
import { targetOf } from '@/lib/automation/targets';
import { BANDS, DEFAULTS, OPEN, attackFor, beforeNext, changeOf, clamp, clean, closer, doesNothing, endsFor, hardFor, isOlder, isPlain, overBy, ownOf, tailFor, withOwn } from '@/lib/audio/effects/transient/rules';
import { settingsFor } from '@/lib/audio/effects/transient/sounds';
import { bringBack, canTakeBack, memory, put, step, takeBack } from '@/lib/audio/effects/transient/steps';
import { studyOf } from '@/lib/audio/effects/transient/study';
import { useLocale } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { usePlugin } from '../kit';
import { PresetMenu } from '../kit/Faceplate';
import { U } from '../kit/units';
import { usePlateKeys } from '../kit/usePlateKeys';
import { beatNow } from '../limiter/Listening';
import { Listening } from '../make-room/Listening';
import { BEFORE, INK, draw, drawOutline, places, read } from './Picture';
import { inWords, sentence, shortly, signed } from './words';

const FULL = { width: 760, height: 450 };
const SMALL = { width: 380, height: 320 };
const KEY = 'dawg-transient-small';
const RATE = 44100; // of what is listened to
const GRIP = 38; // px; see transient.css
const remembered = () => { try { return window.localStorage.getItem(KEY) === '1'; } catch { return false; } };
const looked = new Map(); // effect -> what was looked at last: opened again it shows the same sound
const factor = (db) => 10 ** ((db || 0) / 20);

/** Only the latest question counts: while one is answered, the last of the others waits */
function useLatest(ask) {
  const latest = useRef(ask), busy = useRef(false), next = useRef(null);
  latest.current = ask;
  return useCallback(async (...args) => {
    next.current = args;
    if (busy.current) return;
    busy.current = true;
    while (next.current) {
      const question = next.current;
      next.current = null;
      try { await latest.current(...question); } catch (error) { console.warn('Transient:', error); }
    }
    busy.current = false;
  }, []);
}

function useStudy(at) {
  const study = useMemo(() => studyOf(at), [at]), [, refresh] = useReducer((n) => n + 1, 0);
  useEffect(() => study.watch(refresh), [study]);
  return study;
}

/** The hit of a recording that is shown first: one that runs into the next, else a long one */
const firstHit = ({ who, facts }) => {
  const runs = who.filter((id) => facts[id].runs?.ms > 250).sort((a, b) => facts[b].runs.db - facts[a].runs.db)[0];
  return runs || [...who].sort((a, b) => facts[b].was - facts[a].was)[0];
};

export default function TransientUI(props) {
  const { effect, effectNode, trackId, definition } = props, { t, locale } = useLocale(), frame = useContext(WindowFrameContext);
  // The node plays by itself what the project says
  const p = usePlugin({ ...props, effectNode: undefined }), num = useMemo(() => inWords(locale), [locale]);
  const at = useMemo(() => [trackId, effect.id], [trackId, effect.id]), study = useStudy(at), { status } = study;
  const root = useRef(null), box = useRef(null), canvas = useRef(null), tabs = useRef(null), ears = useRef(null);
  const settings = useMemo(() => clean(effect.settings), [effect.settings]), older = isOlder(settings), playing = usePlaybackStore((s) => s.isPlaying);
  const [plain, setPlain] = useState(false), [alone, setAlone] = useState(false), [details, setDetails] = useState(false), [menu, setMenu] = useState(null);
  const [chosen, setChosen] = useState(() => looked.get(effect.id) || null), [area, setArea] = useState({ width: 0, height: 0 }), [size, setSize] = useState('mid'), [tight, setTight] = useState(false), [tall, setTall] = useState(false);
  const [measured, setMeasured] = useState(null), [pulled, setPulled] = useState(null), [near, setNear] = useState(null), [, refresh] = useReducer((n) => n + 1, 0);
  const small = size === 'small', track = useMixerStore((s) => s.mixerTracks.find((x) => x.id === trackId));

  // ---- what was heard. While something new is listened to, this is the old song
  const seen = study.current, waiting = status.state === 'listening', stale = waiting && Boolean(seen), blank = ['empty', 'still', 'failed'].includes(status.state) ? status.state : null;
  const mode = seen?.mode, sounds = mode === 'sounds', hits = mode === 'hits', who = !seen ? null : seen.who.includes(chosen) ? chosen : hits ? firstHit(seen) : seen.who.find((id) => /snare/i.test(seen.names[id])) || seen.who[0];
  // Settings of a kit that was copied here: found by their recordings
  const own = useMemo(() => (sounds ? { ...settings, sounds: settingsFor(settings.sounds, seen.place.sounds) } : settings), [settings, sounds, seen]);
  const sound = sounds ? who : null, set = ownOf(own, sound), touched = older ? !doesNothing(settings) : !isPlain(set), top = own.top, id = seen?.id ?? null;
  useEffect(() => { study.prefer = chosen || undefined; }, [study, chosen]);
  const look = (next) => { looked.set(effect.id, next); setChosen(next); setPulled(null); };

  // What the song moves stands here as it is at the hit that is shown, and goes along while it plays
  const moves = seen?.moves, shownAt = who && moves?.size ? seen.song.map.beatAfter(seen.start, seen.facts[who].shown.t / RATE) : null, standing = { ...own };
  if (shownAt !== null && !pulled) for (const [key, lane] of moves) { const value = laneValueAt(lane, shownAt); if (typeof own[key] === 'number' && Number.isFinite(value)) standing[key] = Math.round(value * 100) / 100; }
  const moved = (key) => Boolean(moves?.has(key)) && !older && !(sound && own.sounds[sound]);
  const attackTarget = targetOf(p.place('attack'), { label: 'Attack', min: -12, max: 12, unit: U.db }), tailTarget = targetOf(p.place('tail'), { label: 'Sustain', min: 0, max: 2000, unit: U.ms });
  const heardAttack = useHeard(moves?.has('attack') && !pulled ? attackTarget : null, standing.attack), heardTail = useHeard(moves?.has('tail') && !pulled ? tailTarget : null, standing.tail), heard = { ...standing, attack: Math.round(heardAttack * 10) / 10, tail: Math.round(heardTail) };

  const asked = JSON.stringify([id, standing, seen?.who.length, seen?.over]);
  const measure = useLatest(async (key, now) => { const result = await study.look(now); if (result) setMeasured({ key, id: study.shown?.id, ...result }); });
  useEffect(() => { if (id && !p.bypass) measure(asked, standing); }, [asked, p.bypass]); // eslint-disable-line react-hooks/exhaustive-deps
  const fresh = measured && measured.id === id ? measured : null, all = fresh?.all, v = who && all?.[who], facts = who && seen.facts[who];
  const [view, setView] = useState(null), [answer, setAnswer] = useState(null), known = answer?.id === id && answer.who === who && answer.top === top ? answer : (who && study.answer(who, top) && { ...study.answer(who, top), id, who, top }) || null;
  // How it answers takes longest to find out: the hit itself is shown first
  const met = Boolean(v) && view?.who === who && view.id === id;
  useEffect(() => {
    if (!met) return undefined;
    let gone = false;
    study.learn(who, top).then((next) => { if (next && !gone) setAnswer({ ...next, id, who, top }); }).catch((error) => console.warn('Transient:', error));
    return () => { gone = true; };
  }, [study, id, who, top, met]);

  // ---- the picture of one hit
  const reach = known?.longest ?? facts?.was, seconds = facts ? clamp(Math.max(facts.was * 1.45, (v?.ends || 0) * 1.15, Math.min(reach * 1.12, facts.was * 2.2), facts.shown.next && (facts.shown.next.after / RATE) * 1000 < facts.was * 2.2 ? (facts.shown.next.after / RATE) * 1000 + 70 : 0), 230, 1300) / 1000 : 0.5;
  const idle = isPlain(heard) && !older && Object.values(own.sounds).every(isPlain), columns = clamp(Math.round(area.width), 200, 1400);
  const paint = useLatest(async (target, now, options, same) => { const next = await study.picture(target, now, options); if (next) setView({ ...read(next, same), id: study.shown?.id }); });
  const holding = Boolean(pulled), scale = useRef(seconds);
  if (!holding) scale.current = seconds; // while it is held the picture keeps the scale it was taken with
  const wide = scale.current;
  useEffect(() => { if (id && who && area.width && !p.bypass) paint(who, heard, { before: BEFORE, after: wide, columns }, idle); }, [id, who, JSON.stringify(heard), wide, columns, idle, p.bypass]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = view?.who === who && view.id === id ? view : null, place = places(area.width, area.height, shown?.seconds || wide);

  // ---- changes. A drag is one step, from where it began
  const grab = useRef(null), later = useRef(0), aiming = useRef(0);
  const settle = useCallback(() => { clearTimeout(later.current); const { current: before } = grab; grab.current = null; if (before && step(at, before)) refresh(); }, [at]);
  const change = useCallback((values) => { aiming.current++; clearTimeout(later.current); grab.current ||= memory(at); setPlain(false); put(at, values, { clearPreset: true }); }, [at]);
  useEffect(() => () => { aiming.current++; settle(); }, [settle]);
  const now = () => { const s = clean(memory(at)?.settings); return sounds ? { ...s, sounds: { ...s.sounds, ...settingsFor(s.sounds, seen.place.sounds) } } : s; };
  const setOwn = (values) => change(withOwn(now(), sound, values));
  /** The tail is brought to where it was pulled: tried again until what was asked for is what is heard. Part of the same step */
  const aim = async (ms) => {
    const ticket = ++aiming.current, tried = [], base = ownOf(now(), sound);
    let { tail } = base;
    if (tail && Number.isFinite(ms)) for (let i = 0; i < 5; i++) {
      const heard = await study.ends(who, { ...base, tail }, top).catch(() => null);
      if (ticket !== aiming.current) return;
      if (heard === null) break;
      tried.push([tail, heard]);
      const next = closer(tried, ms);
      if (next === null || tried.some(([was]) => was === next)) break;
      tail = next;
    }
    // Some tails fall away and leave a long quiet rest: then it is what comes closest, with the longest setting that gets there
    const best = Math.min(...tried.map(([, got]) => Math.abs(got - ms)));
    let got = null;
    if (tried.length) [tail, got] = tried.filter(([, ends_]) => Math.abs(ends_ - ms) <= best + 2).sort((a, b) => b[0] - a[0])[0];
    if (got !== null && known && !changeOf({ hard: 0, ends: got, was: known.was }).tail) tail = 0; // nothing that could be heard
    if (tail !== base.tail) put(at, withOwn(now(), sound, { tail }), { clearPreset: true });
    settle();
  };
  const once = (values, ms = null) => { settle(); setOwn(values); if (ms === null) settle(); else aim(ms); };
  const whole = (values) => { settle(); change(values); settle(); };
  const toAll = () => whole({ ...set, sounds: {} });
  const loadPreset = (preset) => { settle(); const before = memory(at); setPlain(false); p.loadPreset(preset); step(at, before); refresh(); };
  /** To the engine of today: as hard and as long as it is heard now */
  const renew = () => {
    const a = who && study.answer(who, OPEN), [attack, sustain] = BANDS[clamp(Math.floor(settings.frequencyTargeting), 0, 3)], hard = settings[attack] * settings.mix;
    const next = a && v ? { ...attackFor(a, Math.abs(v.hard) < 0.3 ? 0 : v.hard), ...(settings[sustain] ? tailFor(a, v.ends) : { tail: 0, ring: 0 }) } : { attack: Math.round(clamp(hard, -12, 12) * 10) / 10, tail: 0, ring: 0 };
    whole({ ...DEFAULTS, ...next });
  };

  // ---- only listened to
  useEffect(() => {
    const mine = ears.current = new Listening(effectNode, trackId, effect.id, () => { setPlain(false); setAlone(false); });
    return () => { mine.end(); setPlain(false); setAlone(false); };
  }, [effectNode, trackId, effect.id]);
  const louder = fresh?.louder || 0, possible = Boolean(seen) && !blank && !p.bypass, comparing = plain && possible;
  useEffect(() => { ears.current?.before(comparing ? { gain: factor(louder), kicks: {} } : null); }, [comparing, louder, effectNode]);
  useEffect(() => { ears.current?.only(alone ? [trackId] : null); }, [alone, trackId, effectNode]);
  useEffect(() => { if (!possible) setPlain(false); }, [possible]);

  // ---- its size
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      const { offsetWidth: w, offsetHeight: h } = root.current || {};
      if (!w) return;
      setSize(w < 560 || h < 340 ? 'small' : w >= 1000 && h >= 560 ? 'large' : 'mid');
      setTall(h >= 560);
      const { clientWidth: width, clientHeight: height } = box.current;
      setArea((was) => (was.width === width && was.height === height ? was : { width, height }));
    });
    observer.observe(root.current);
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);

  // ---- where the pulled places are
  const canPull = Boolean(known) && !older && !p.bypass && !blank, next = facts?.shown.next, nextAt = next ? next.after / RATE : null;
  // A bass and a melody are there to last: only a short hit, or one in a recording, can run into the next
  const runs = v?.runs && (hits || seen.short.includes(who)) ? v.runs : null, lasts = facts && v && !runs && v.ends >= (facts.shown.until / RATE) * 1000 - 12;
  const hard = pulled?.hard ?? (playing && moved('attack') && known ? hardFor(known, heardAttack) : v?.hard ?? 0), endsNow = v ? (runs && nextAt ? Math.min(v.ends, nextAt * 1000 - 5) : lasts ? Math.min(v.ends, (facts.shown.until / RATE) * 1000) : v.ends) : facts?.was ?? 0, ends = pulled?.ms ?? (playing && moved('tail') && known ? endsFor(known, heardTail) : endsNow);
  const ready = Boolean(shown && facts && (v || !waiting)), front = { x: place.x(0.004), y: clamp(place.y((shown?.head ?? 0) + (older ? v?.hard ?? 0 : hard)) - GRIP / 2 - 2, GRIP / 2, Math.max(GRIP / 2, place.floor - 24)) };
  const tail = { x: clamp(place.x(ends / 1000), 22, Math.max(22, area.width - 22)), y: place.floor - clamp((place.floor - place.roof) * 0.42, 44, 130) };
  if (Math.abs(tail.x - front.x) < 44 && Math.abs(tail.y - front.y) < 44) tail.y = Math.min(place.floor - 20, front.y + 46);
  const nameOf = (one) => (hits ? t('transient.thisHit') : seen?.names[one] || t('transient.thisSound')), name = who ? nameOf(who) : '';

  const pull = (e, end) => {
    if (!canPull || !v || plain || e.button) return;
    e.preventDefault();
    const target = e.currentTarget, from = end ? e.clientX : e.clientY, start = end ? endsNow : v.hard;
    target.setPointerCapture?.(e.pointerId);
    target.focus({ preventScroll: true });
    settle();
    let went = null;
    const move = (m) => {
      const by = (end ? m.clientX : m.clientY) - from;
      if (went === null && Math.abs(by) < 3) return;
      if (end) {
        const wish = start + place.time(by) * 1000, inside = clamp(wish, known.shortest, known.longest), ms = Math.abs(inside - known.was) < 0.025 * known.was + 3 ? known.was : inside;
        went = ms;
        setPulled({ ms, limit: wish > known.longest + 12 ? 'transient.limit.long' : wish < known.shortest - 12 ? (sounds ? 'transient.limit.shared' : 'transient.limit.short') : ms === known.was ? 'transient.limit.same' : null });
        setOwn(tailFor(known, ms));
      } else {
        const wish = start + place.level(by), inside = clamp(wish, known.softest, known.hardest), to = Math.abs(inside) < 0.4 ? 0 : inside;
        went = to;
        setPulled({ hard: to, limit: wish > known.hardest + 0.6 ? (top < OPEN ? 'transient.limit.held' : 'transient.limit.hard') : wish < known.softest - 0.6 ? 'transient.limit.soft' : null });
        setOwn(attackFor(known, to));
      }
    };
    const letGo = () => {
      target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', letGo); target.removeEventListener('pointercancel', letGo);
      if (went === null) return;
      if (end) aim(went === known.was ? null : went); else settle();
      setPulled((was) => was && { ...was, limit: null, done: true });
    };
    target.addEventListener('pointermove', move); target.addEventListener('pointerup', letGo); target.addEventListener('pointercancel', letGo);
  };
  // What was pulled stands until it has been measured
  useEffect(() => { if (pulled?.done && measured?.key === asked && !grab.current) setPulled(null); }, [pulled, measured, asked]);
  const nudge = (end, by, far) => {
    if (!canPull || !v) return;
    const before = grab.current; // presses in a row are one step
    if (end) { const ms = clamp((pulled?.ms ?? endsNow) + by * (far ? 50 : 10), known.shortest, known.longest); setPulled({ ms }); setOwn(tailFor(known, ms)); } else { const to = clamp(Math.round((hardFor(known, ownOf(now(), sound).attack) + by * (far ? 2 : 0.5)) * 2) / 2, known.softest, known.hardest); setPulled({ hard: to }); setOwn(attackFor(known, to)); }
    grab.current = before || grab.current;
    clearTimeout(later.current);
    later.current = setTimeout(() => { if (end) aim(null); else settle(); setPulled((was) => was && { ...was, done: true }); }, 600);
  };

  // ---- drawing
  const beats = useMemo(() => {
    if (!seen || !who) return null;
    const { song, place: spot, start, facts: f } = seen;
    if (hits) return { list: [song.map.beatAfter(start, f[who].shown.t / RATE)] };
    const index = spot.sounds.findIndex((s) => s.id === who);
    return { list: spot.score.filter((n) => index < 0 || n.sound === index).map((n) => n.beat) };
  }, [seen, who, hits]);
  const since = useRef(null);
  since.current = () => {
    if (!beats || !seen) return null;
    const beat = beatNow(), { playbackMode } = usePlaybackStore.getState(), { song } = seen;
    if (beat === null || (playbackMode === 'song') !== (song.line === 'song')) return null;
    const here = song.line === 'song' ? beat : beat % song.beats, last = beats.list.findLast((b) => b <= here + 1e-6);
    return last === undefined ? null : song.map.secondsBetween(last, here);
  };
  const scene = useRef(null);
  scene.current = () => {
    const { current: c } = canvas, { width, height } = area;
    if (!c || !width) return;
    const dots = window.devicePixelRatio || 1, w = Math.round(width * dots), h = Math.round(height * dots);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dots, 0, 0, dots, 0, 0);
    if (blank === 'still') { drawOutline(g, width, height, status.outline); return; }
    if (blank) { g.clearRect(0, 0, width, height); return; }
    draw(g, width, height, { view: shown, plain: comparing || p.bypass, mark: nextAt !== null ? { at: nextAt, runs: Boolean(runs) } : null, playing: playing ? since.current() : null, large: size === 'large' });
  };
  useLayoutEffect(() => { scene.current(); });
  useEffect(() => {
    if (!playing) return undefined;
    let frameId = requestAnimationFrame(function turn() { scene.current(); frameId = requestAnimationFrame(turn); });
    return () => cancelAnimationFrame(frameId);
  }, [playing]);
  useEffect(() => { document.fonts?.ready?.then(() => scene.current?.()); }, []);
  useLayoutEffect(() => { const { current: e } = tabs; if (!e) return; e.dataset.tight = ''; delete e.dataset.tight; const over = e.scrollWidth > e.clientWidth + 1; if (over !== tight) setTight(over); e.querySelector('[aria-checked=true]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }, [all, who, area.width, seen, tight]);

  // ---- small and large
  const panelId = `effect-${effect.id}`;
  const resizeTo = useCallback((on) => {
    const { panels, updatePanelState } = usePanelsStore.getState(), panel = panels[panelId];
    try { window.localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* it opens large next time */ }
    if (panel) updatePanelState(panelId, on ? { fullSize: panel.size && panel.size.width > 600 ? panel.size : null, size: SMALL } : { size: panel.fullSize || FULL });
  }, [panelId]);
  useEffect(() => { const panel = usePanelsStore.getState().panels[panelId]; if (panel && !panel.size && remembered()) resizeTo(true); }, [panelId, resizeTo]);

  // ---- keys
  const back = { undo: () => { aiming.current++; settle(); setPlain(false); setPulled(null); takeBack(effect.id); refresh(); }, redo: () => { aiming.current++; settle(); setPlain(false); setPulled(null); bringBack(effect.id); refresh(); } };
  const onEscape = () => { if (menu) return false; if (details) setDetails(false); else frame?.onClose(); return true; };
  const onKey = (e) => {
    const end = e.target.closest?.('[data-grip]')?.dataset.grip, by = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
    if (!end || !by || e.ctrlKey || e.metaKey || e.altKey) return false;
    e.preventDefault();
    nudge(end === 'tail', by, e.shiftKey);
    return true;
  };
  usePlateKeys(root, back, { onEscape, onKey });
  const inInput = (e) => {
    if (e.target.tagName !== 'INPUT') return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onEscape(); } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.stopPropagation(); back[e.shiftKey ? 'redo' : 'undo'](); }
  };
  const walk = (e, list, here, go) => { const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!by) return; e.preventDefault(); e.stopPropagation(); go(list[(list.indexOf(here) + by + list.length) % list.length]); };

  // ---- what to say
  const percent = Math.round(100 * (status.share || 0)), channel = track?.name || trackId, told = v && pulled ? { ...v, hard: pulled.hard ?? v.hard, ends: pulled.ms ?? v.ends } : v, changed = v && (touched || pulled), over = fresh ? overBy(fresh.over, seen?.over ?? null) : 0, words = { t, num, locale };
  const markName = (at) => at?.name || t('transient.nextHitShort'), begin = (text) => text.charAt(0).toLocaleUpperCase(locale === 'en' ? 'en' : 'tr') + text.slice(1), before = facts?.runs, cut = before && !v?.runs && set.tail && !older && !pulled, freed = cut && v?.ends <= before.ms + 25;
  const said = changed ? sentence(name, told, { ...words, now: freed ? before.name || t('transient.next') : null }) : null;
  const leak = !older && fresh?.leaks?.find((l) => l.with === who), leaked = !older && !leak && fresh?.leaks?.find((l) => l.who === who);
  const mine = seen?.place.sounds.find((s) => s.id === who), only = seen?.place.sounds.length === 1 ? seen.place.sounds[0] : null, sampler = only && !hits && only.instrument.type === 'sample' && (only.pad || (!only.instrument.multiSamples?.length && !only.instrument.slices?.length)) ? only.instrument : null;
  const hold = async () => {
    const ticket = ++aiming.current, to = await study.hold(own).catch(() => null);
    if (to !== null && ticket === aiming.current) whole({ top: Math.min(to, OPEN - 0.1) });
  };
  let main = null, more = '', action = null;
  if (p.bypass) main = [{ text: t('transient.off') }];
  else if (seen && who && !blank) {
    const shifts = [moved('attack') && 'Attack', (moved('tail') || moved('ring')) && 'Sustain'].filter(Boolean).join(` ${t('transient.and')} `), does = shifts ? [{ text: t('transient.moves', { name }) }] : said || [{ text: runs ? t('transient.say.runs', { name, next: runs.name || t('transient.next') }) : t('transient.say.same', { name }) }];
    if (plain) { main = [{ text: t('transient.plain') }]; more = said ? t('transient.plainWas', { what: said.map((s) => s.text).join('') }) : t('transient.plainSame'); } else {
      main = does;
      if (older) { more = t('transient.older'); action = { says: t('transient.renew'), does: renew }; } else if (shifts) more = t('transient.moved', { what: shifts });
      else if (over && !isPlain(set)) { more = t('transient.over', { db: num(Math.max(0.5, Math.round(over * 2) / 2)) }); action = { says: t('transient.hold'), does: hold }; } else if (runs) {
        more = !said ? t('transient.whyRuns') : hits ? t('transient.allHits', { count: seen.who.length }) : t('transient.stillRuns', { next: markName(runs) });
        if (known) action = { says: begin(t('transient.endBefore', { next: markName(runs) })), does: () => { const ms = beforeNext(known, runs); once(tailFor(known, ms), ms); } };
      } else if (cut && !freed && sounds) more = t(mine && mine.instrument.mixerTrackId !== trackId ? 'transient.underGroup' : 'transient.under', { name, next: markName(before) });
      else if (leak) more = t(leak.db > 0 ? 'transient.leakHarder' : 'transient.leakSofter', { name, other: nameOf(leak.who), db: num(Math.round(Math.abs(leak.db) * 2) / 2) });
      else if (leaked) more = t(leaked.db > 0 ? 'transient.leakedHarder' : 'transient.leakedSofter', { other: nameOf(leaked.with), db: num(Math.round(Math.abs(leaked.db) * 2) / 2) });
      else if (top < OPEN && set.attack > 1 && known && !changeOf({ ...v, ends: v.was }).hard) more = t('transient.noRoom');
      else if (hits && said) more = t('transient.allHits', { count: seen.who.length });
      else if (sampler && said && !set.attack && set.tail) { more = t('transient.decay'); action = { says: t('transient.openSampler'), does: () => usePanelsStore.getState().handleEditInstrument(sampler), quiet: true }; } else if (said) more = t('transient.compareIt');
      else more = t('transient.howTo');
      if (stale) more = t('transient.oldSong', { percent });
    }
  }
  const others = sounds && !older && !plain && !isPlain(set) && seen.who.some((other) => JSON.stringify(ownOf(own, other)) !== JSON.stringify(set));
  const legend = shown && !comparing && !p.bypass ? [shown.added && [INK.red, t('transient.legend.added')], shown.taken && ['hatched', t('transient.legend.taken')], shown.others && ['#b6c2c4', t('transient.legend.others')]].filter(Boolean) : [];
  const grip = (end) => {
    const spot = end ? tail : front, value = end ? ends : hard, target = end ? tailTarget : attackTarget, differs = end ? changeOf(v || { ends: 0, was: 0, hard: 0 }).tail || pulled?.ms : pulled?.hard ?? changeOf(v || { ends: 0, was: 0, hard: 0 }).hard;
    const hint = pulled?.limit && (end ? pulled.ms !== undefined : pulled.hard !== undefined) ? t(pulled.limit) : end ? (runs && !pulled ? t('transient.tailRuns', { next: markName(runs) }) : t(lasts && !pulled ? 'transient.tailLasts' : 'transient.tailHint')) : t('transient.frontHint'), text = end ? `Sustain ${Math.round(value)} ms` : `Attack${signed(value, num)}`;
    const right = !end || spot.x + 24 + 200 < area.width, style = end ? { left: right ? spot.x + 24 : undefined, right: right ? undefined : area.width - spot.x + 24, top: spot.y - 19 + (Math.abs(spot.y - front.y) < 40 && spot.x < front.x + 250 ? 42 : 0) } : { left: spot.x + 24, top: clamp(spot.y - 19, 2, area.height) };
    return (
      <React.Fragment key={end ? 'tail' : 'front'}>
        <div className="transient-grip fp-nodrag" data-grip={end ? 'tail' : 'front'} data-held={(pulled && !pulled.done && (end ? pulled.ms !== undefined : pulled.hard !== undefined)) || undefined} data-still={!canPull || undefined} role="slider" tabIndex={canPull ? 0 : -1} aria-disabled={!canPull}
          aria-orientation={end ? 'horizontal' : 'vertical'} aria-label={t(end ? 'transient.tailLabel' : 'transient.frontLabel', { name })} aria-valuenow={Math.round(value * 10) / 10} aria-valuemin={Math.round(end ? known?.shortest ?? 0 : known?.softest ?? -12)} aria-valuemax={Math.round(end ? known?.longest ?? 2000 : known?.hardest ?? 12)} aria-valuetext={text}
          title={t(end ? 'transient.tailTitle' : 'transient.frontTitle')} style={{ transform: `translate(${Math.round(spot.x)}px, ${Math.round(spot.y)}px)`, '--foot': `${Math.max(0, place.floor - spot.y - GRIP / 2)}px` }}
          onPointerDown={(e) => pull(e, end)} onPointerEnter={() => setNear(end)} onPointerLeave={() => setNear(null)} onFocus={() => setNear(end)} onBlur={() => setNear(null)}
          onDoubleClick={() => { if (canPull) once(end ? { tail: 0, ring: 0 } : { attack: 0 }); }} onContextMenu={(e) => openAutomationMenu(e, target, end ? settings.tail : settings.attack)}>
          {end ? <MoveHorizontal size={21} strokeWidth={2.3} /> : <MoveVertical size={21} strokeWidth={2.3} />}
        </div>
        <p className="transient-says-where" data-changed={Boolean(differs) || undefined} data-open={near === end || undefined} style={style}><b>{text}</b><span>{hint}</span></p>
      </React.Fragment>
    );
  };
  const dial = (key, label, min, max, value, text, says, onValue, ms = false, by = 0.1) => (
    <React.Fragment key={key}>
      <label htmlFor={`${panelId}-${key}`}>{label}</label>
      <div><input id={`${panelId}-${key}`} type="range" min={min} max={max} step={by} value={clamp(value, min, max)} disabled={p.bypass || (!older && !known)} aria-valuetext={text} onChange={(e) => onValue(Number(e.target.value))}
        onPointerUp={() => (ms ? aim(pulled?.ms ?? null) : settle())} onKeyUp={() => { clearTimeout(later.current); later.current = setTimeout(() => (ms ? aim(null) : settle()), 600); }} onBlur={settle} /><output>{text}</output></div>
      <p>{says}</p>
    </React.Fragment>
  );
  const [oldAttack, oldSustain] = BANDS[clamp(Math.floor(settings.frequencyTargeting), 0, 3)], onlyThis = sounds ? `${t('transient.onlyThis', { name })} ` : '', index = hits ? seen.who.indexOf(who) : 0;

  return (
    <div ref={root} className="transient" data-size={size} data-off={p.bypass || undefined} data-plain={comparing || undefined} data-details={details || undefined} data-tall={tall || undefined} data-state={status.state} data-type={definition.type} tabIndex={-1} role="group" aria-label={`Transient: ${channel}`} onKeyDown={inInput}>
      <header className="fp-drag" onDoubleClick={(e) => { if (!e.target.closest('.fp-nodrag')) frame?.onMaximize(); }}>
        <button type="button" className="transient-icon fp-nodrag" aria-pressed={!p.bypass} title={t(p.bypass ? 'plate.on' : 'plate.bypass')} onClick={p.toggleBypass}><Power size={15} strokeWidth={2.4} /></button>
        <h2>Transient</h2>
        <p>{t('transient.why')}</p>
        {canTakeBack(effect.id) && <button type="button" className="transient-undo fp-nodrag" title={t('transient.undoHint')} onClick={back.undo}>{t('transient.undo')}</button>}
        <button type="button" className="transient-icon fp-nodrag" title={t(small ? 'limiter.large' : 'limiter.small')} onClick={() => resizeTo(!small)}><Minus size={16} /></button>
        {frame && <button type="button" className="transient-icon fp-nodrag" title={t('plate.close')} onClick={frame.onClose}><X size={16} /></button>}
      </header>

      {sounds && !blank && (
        <div ref={tabs} className="transient-tabs fp-nodrag" role="radiogroup" aria-label={t('transient.whichSound')} data-tight={tight || undefined} onKeyDown={(e) => walk(e, seen.who, who, look)}>
          {seen.who.map((one) => { const says = !isPlain(ownOf(own, one)) && all?.[one] ? shortly(all[one], words) : ''; return <button key={one} type="button" role="radio" aria-checked={one === who} tabIndex={one === who ? 0 : -1} data-set={says ? '' : undefined} title={says ? `${nameOf(one)}: ${says}` : undefined} onClick={() => look(one)}>{nameOf(one)}{says && <small>{says}</small>}</button>; })}
        </div>
      )}
      {hits && !blank && (
        <div className="transient-hits fp-nodrag" role="group" aria-label={t('transient.whichHit')}>
          {seen.who.length > 1 && <><span>{t('transient.lookingAt')}</span><button type="button" aria-label={t('transient.hitBefore')} disabled={!index} onClick={() => look(seen.who[index - 1])}><ChevronLeft size={16} /></button><b aria-live="polite">{t('transient.hitOf', { no: index + 1, count: seen.who.length })}</b><button type="button" aria-label={t('transient.hitAfter')} disabled={index === seen.who.length - 1} onClick={() => look(seen.who[index + 1])}><ChevronRight size={16} /></button></>}
          <p>{older && seen.place.part.players.length ? t('transient.hitsOlder') : trackId === 'master' ? t('transient.hitsMaster') : t('transient.hitsRecording')}<b>{t('transient.hitsAll')}</b></p>
        </div>
      )}

      <div ref={box} className="transient-hit" data-old={stale || undefined}>
        <canvas ref={canvas} aria-hidden="true" />
        {seen && !blank && ready && !comparing && !p.bypass && (older ? null : [false, true].map(grip))}
        {seen && !blank && legend.length > 0 && !small && <ul aria-hidden="true">{legend.map(([ink, text]) => <li key={text}><i data-ink={ink === 'hatched' ? '' : undefined} style={ink === 'hatched' ? undefined : { background: ink }} />{text}</li>)}</ul>}
        {ready && !blank && nextAt !== null && place.x(nextAt) < area.width - 8 && <p className="transient-next" data-runs={runs ? '' : undefined} style={{ right: place.x(nextAt) + 130 > area.width ? 6 : undefined, left: place.x(nextAt) + 130 > area.width ? undefined : place.x(nextAt) + 4, top: area.height < 190 ? place.floor - 24 : place.x(nextAt) + 130 < area.width - 330 ? 4 : 30 }}>{next.name ? t('transient.nextIs', { name: next.name }) : t('transient.nextHitShort')}</p>}
        {waiting && <p className="transient-share" role="status">{t(seen ? (small ? 'transient.renewing' : 'transient.again') : 'transient.hears', { percent })}</p>}
        {!waiting && seen && sounds && seen.waiting.length > 0 && !small && <p className="transient-share" role="status">{t('transient.others', { count: seen.waiting.length })}</p>}
        {blank && (
          <div className="transient-blank" role="status">
            <b>{t(`transient.blank.${blank}`)}</b><p>{t(`transient.blank.${blank}.why`, { channel })}</p>
            {blank === 'failed' && <button type="button" onClick={() => study.retry()}>{t('limiter.retry')}</button>}
            {blank === 'still' && !doesNothing(settings) && <button type="button" onClick={() => whole({ ...DEFAULTS })}>{t('transient.clear')}</button>}
          </div>
        )}
      </div>

      {!blank && (
        <div className="transient-says">
          <div><p aria-live="polite">{main ? main.map((s, i) => (s.strong ? <em key={i}>{s.text}</em> : <React.Fragment key={i}>{s.text}</React.Fragment>)) : waiting ? t('transient.listening') : ''}</p>{more && <p>{more}</p>}</div>
          {others && <button type="button" className="transient-link fp-nodrag" onClick={toAll}>{t(seen.place.sounds.every((s) => s.pad) ? 'transient.toKit' : 'transient.toAll')}</button>}
          {action && !p.bypass && <button type="button" className="transient-do fp-nodrag" data-quiet={action.quiet || undefined} onClick={action.does}>{action.says}</button>}
        </div>
      )}

      {details && !blank && seen && (
        <div className="transient-fine fp-nodrag" role="group" aria-label={t('transient.details')}>
          {older ? (
            <>
              {dial('attack', 'Attack', -12, 12, settings[oldAttack], `${settings[oldAttack] > 0 ? '+' : settings[oldAttack] < 0 ? '−' : ''}${num(settings[oldAttack])} dB`, t('transient.old.attack'), (x) => change({ [oldAttack]: x }))}
              {dial('sustain', 'Sustain', -12, 12, settings[oldSustain], `${settings[oldSustain] > 0 ? '+' : settings[oldSustain] < 0 ? '−' : ''}${num(settings[oldSustain])} dB`, t('transient.old.sustain'), (x) => change({ [oldSustain]: x }))}
              {dial('mix', 'Mix', 0, 1, settings.mix, `%${Math.round(settings.mix * 100)}`, t('transient.old.mix'), (x) => change({ mix: x }), false, 0.01)}
              <span>{t('transient.old.band')}</span>
              <div className="transient-bands" role="radiogroup" aria-label={t('transient.old.band')} onKeyDown={(e) => walk(e, [0, 1, 2, 3], Math.floor(settings.frequencyTargeting), (x) => whole({ frequencyTargeting: x }))}>{[0, 1, 2, 3].map((x) => <button key={x} type="button" role="radio" aria-checked={Math.floor(settings.frequencyTargeting) === x} tabIndex={Math.floor(settings.frequencyTargeting) === x ? 0 : -1} onClick={() => whole({ frequencyTargeting: x })}>{t(`transient.old.band${x}`)}</button>)}</div>
              <p>{settings.frequencyTargeting >= 1 ? t('transient.old.splits', { low: Math.round(settings.lowCrossover), high: Math.round(settings.highCrossover) }) : t('transient.old.whole')}</p>
            </>
          ) : (
            <>
              {dial('attack', 'Attack', Math.floor((known?.softest ?? -12) * 10) / 10, Math.ceil((known?.hardest ?? 12) * 10) / 10, hard, `${hard > 0.04 ? '+' : hard < -0.04 ? '−' : ''}${num(hard)} dB`, onlyThis + t('transient.does.attack'), (x) => { setPulled({ hard: x, done: true }); setOwn(attackFor(known, x)); })}
              {dial('tail', 'Sustain', Math.round(known?.shortest ?? 0), Math.round(known?.longest ?? 1000), ends, `${Math.round(ends)} ms`, onlyThis + t('transient.does.tail'), (x) => { setPulled({ ms: x, done: true }); setOwn(tailFor(known, x)); }, true, 1)}
              <span id={`${panelId}-hold`}>{t('transient.hold')}</span>
              <button type="button" role="switch" className="transient-switch" aria-checked={top < OPEN} aria-labelledby={`${panelId}-hold`} onClick={() => (top < OPEN ? whole({ top: OPEN }) : hold())} />
              <p>{t('transient.does.hold')}</p>
            </>
          )}
          <button type="button" className="transient-link" onClick={(e) => setMenu(menu ? null : e.currentTarget)}>{t('limiter.saved')}</button>
        </div>
      )}

      {!blank && (
        <div className="transient-hear fp-nodrag" role="group" aria-label={t('limiter.hear')}>
          <b>{t('limiter.hear')}</b>
          <div role="radiogroup" aria-label={t('limiter.hearBoth')} onKeyDown={(e) => walk(e, [true, false], plain, setPlain)}>
            {[true, false].map((on) => <button key={String(on)} type="button" role="radio" aria-checked={plain === on} tabIndex={plain === on ? 0 : -1} disabled={!possible} onClick={() => setPlain(on)}>{t(on ? 'limiter.without' : 'limiter.with')}</button>)}
          </div>
          <span>{t('transient.even')}</span>
          {trackId !== 'master' && <button type="button" className="transient-alone" aria-pressed={alone} onClick={() => setAlone(!alone)}>{t('transient.alone')}</button>}
          <button type="button" className="transient-link transient-more" aria-expanded={details} onClick={() => setDetails(!details)}>{t(details && !small ? 'limiter.lessDetails' : 'limiter.details')}</button>
        </div>
      )}
      {menu && <PresetMenu p={{ ...p, loadPreset }} anchor={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
