import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, ChevronDown, ChevronLeft, ChevronRight, Minus, Power, X } from 'lucide-react';
import '@fontsource-variable/archivo/wdth.css';
import '../kit/kit.css';
import './makeRoom.css';
import { openAutomationMenu } from '@/components/automation/openMenu';
import { WindowFrameContext } from '@/components/layout/WindowFrameContext';
import { useHeard } from '@/lib/automation/heard';
import { isAutomation } from '@/lib/automation/songAutomation';
import { targetOf } from '@/lib/automation/targets';
import { bringBack, canShorten, changeKick, changeable, moveFader, moveFirst, moveTo, propose, shortenKick, shorterKick, soundNow, step, switchOff, takeBack } from '@/lib/audio/effects/make-room/advice';
import { placeOf, resultsOf, settingsAt } from '@/lib/audio/effects/make-room/results';
import { MOST, clean } from '@/lib/audio/effects/make-room/settings';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useLocale } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { usePlugin } from '../kit';
import { U } from '../kit/units';
import { usePlateKeys } from '../kit/usePlateKeys';
import { KickChannels, OtherKicks } from './Kicks';
import { Listening } from './Listening';
import { Picture } from './Picture';
import { lanes } from './Scene';
import { endOf, isCovered, kickPeaks, signOf } from './sound';
import { note, standing, takeOne } from './steps';
import { UNDER, placeWords, reasonFor, rowsFor } from './words';

const FULL = { width: 720, height: 440 };
const SMALL = { width: 330, height: 202 };
const KEY = 'dawg-room-small';
const NEAR = 0.022; // of the axis: this close to what is proposed, it is meant
const remembered = () => { try { return window.localStorage.getItem(KEY) === '1'; } catch { return false; } };
const told = new WeakSet(); // answers whose picture was seen moving
const NONE = [];
const NOTHING = {};
const backTo = (s) => ({ own: s.own, ...(s.own && { depth: s.depth, back: s.back }) });

/**
 * What the engine makes of a take, with the settings that are heard and without any: { take, laid, now, dry }. Until a new
 * one is measured the last one stays, so that nothing blinks. Empty while nothing is known.
 */
function useMeasured(take, laid, settings, moving) {
  const [state, setState] = useState(NOTHING), last = useRef(NOTHING);
  const { depth, back, align } = settings;
  useEffect(() => () => { if (take) resultsOf(take).close(); }, [take]);
  useEffect(() => {
    if (!take) return undefined;
    let gone = false;
    const results = resultsOf(take), put = (name, value) => { if (!gone && value) setState((s) => ({ ...(s.take === take ? s : { take }), [name]: value })); }, failed = (error) => { if (!gone) console.warn('Dalgakıran could not measure:', error); };
    results.before.then((dry) => put('dry', dry)).catch(failed);
    return () => { gone = true; };
  }, [take]);
  useEffect(() => {
    if (!take) return undefined;
    let gone = false;
    const results = resultsOf(take), put = (now) => { if (!gone && now) setState((s) => ({ ...(s.take === take ? s : { take }), now })); };
    put(results.quick(placeOf({ depth })));
    if (!moving) results.at({ depth, back, align }).then(put).catch((error) => { if (!gone) console.warn('Dalgakıran could not measure:', error); });
    return () => { gone = true; };
  }, [take, depth, back, align, moving]);
  if (!take) last.current = NOTHING;
  else if (state.take === take && state.now && state.dry && (last.current.now !== state.now || last.current.dry !== state.dry)) last.current = { ...state, laid };
  return last.current;
}

export default function MakeRoomUI(props) {
  const { effect, effectNode, trackId, definition } = props;
  const p = usePlugin(props), { t, locale } = useLocale(), frame = useContext(WindowFrameContext);
  const root = useRef(null), stage = useRef(null), canvas = useRef(null), over = useRef(null), picture = useRef(null), listening = useRef(null), latest = useRef({});
  const settings = useMemo(() => clean(effect.settings), [effect.settings]);
  const [status, setStatus] = useState({ state: 'listening', kicks: NONE, candidates: NONE, suits: NONE, basses: NONE });
  const [small, setSmall] = useState(false);
  const [area, setArea] = useState({ width: 554, height: 230 });
  const [page, setPage] = useState({ from: 1, to: 1, many: false });
  const [hear, setHear] = useState('with'); // with | without | turn
  const [old, setOld] = useState(false); // the song as it was is heard right now
  const [alone, setAlone] = useState(false);
  const [box, setBox] = useState(null); // channels | kicks
  const [trial, setTrial] = useState(null); // { base, target, on, playing: it was started from here }
  const [lit, setLit] = useState(null);
  const [details, setDetails] = useState(false);
  const [busy, setBusy] = useState(null);
  const [held, setHeld] = useState(false);
  const [trail, setTrail] = useState(null); // the way the control went by itself: [from, to]
  const bpm = usePlaybackStore((s) => s.bpm) || 120, mode = usePlaybackStore((s) => s.playbackMode);
  const instruments = useInstrumentsStore((s) => s.instruments), mixerTracks = useMixerStore((s) => s.mixerTracks), track = mixerTracks.find((q) => q.id === trackId);
  const faderMoves = useArrangementStore((s) => (s.arrangementClips || NONE).some((c) => isAutomation(c) && !c.muted && c.target.kind === 'channel' && c.target.channelId === trackId && c.target.key === 'volume'));

  // ---- the song, or a kick that is being tried
  const { place, suits = NONE, seeking } = status, ready = status.state === 'ready' && Boolean(status.take?.both.length), tried = trial && suits.find((k) => k.id === trial.on);
  const aim = !ready ? null : tried?.take || status.take;
  const current = useMemo(() => (tried ? clean({ ...settings, ...tried.settings, ...(settings.own && { depth: settings.depth, back: settings.back }) }) : settings), [tried, settings]);
  const target = targetOf(p.place('depth'), { label: t('room.much'), min: 0, max: MOST, unit: U.db }), depth = useHeard(target, current.depth), moving = depth !== current.depth;
  const shown = useMemo(() => ({ ...current, depth }), [current, depth]);
  const { now, dry, laid, take = aim } = useMeasured(aim, status.laid, shown, moving), found = take?.found;
  const steps = useMemo(() => standing(effect.id, instruments, mixerTracks), [effect.id, instruments, mixerTracks]);
  const sign = signOf(laid, bpm), first = steps.first?.made.was?.sign === sign ? steps.first.made.was : null;
  const reason = reasonFor(status, p.bypass), rows = useMemo(() => {
    if (!now || !dry) return null;
    const both = status.compressor && status.kicks.includes(status.compressor.source);
    return rowsFor({ found, now, dry, settings: shown, own: settings.own || moving, steps, can: { shorten: status.shorter !== null && canShorten(status.place), fader: !faderMoves }, first, old, compressor: both, other: status.basses?.[0]?.name, locale });
  }, [found, now, dry, shown, settings.own, moving, steps, status, faderMoves, first, old, locale]);
  const jobs = Object.values(rows || {}).filter((row) => row.job).length, open = !reason && Boolean(rows);
  latest.current = { settings, status, take, trial, steps, old, now, open, small };

  // ---- one step on the list of the studio: what it was, what it is now
  const put = useCallback((values) => useMixerStore.getState().handleMixerEffectChange(trackId, effect.id, values), [trackId, effect.id]);
  const change = useCallback((does, next, then) => step(effect.id, does, () => put(next), () => put(then)), [effect.id, put]);
  const grab = useRef(null);
  const hand = useCallback((values, done) => {
    grab.current ||= backTo(latest.current.settings);
    setTrail(null);
    if (latest.current.old) listening.current.end(true);
    if (!done) { put({ ...values, own: true }); return; }
    const then = grab.current, { settings: found } = latest.current.status.take.found;
    grab.current = null;
    change('hand', values.depth === found.depth && values.back === found.back ? { own: false } : { ...values, own: true }, then);
  }, [change, put]);
  const pull = useCallback((place, done) => {
    const { take: base } = latest.current;
    if (!base) return;
    const proposed = placeOf(base.found.settings), { depth: d, back } = settingsAt(Math.abs(place - proposed) < NEAR ? proposed : place, base);
    setHeld(!done);
    hand({ depth: d, back }, done);
  }, [hand]);
  const asFound = useCallback(() => { const { settings: s } = latest.current; if (s.own) change('hand', { own: false }, backTo(s)); }, [change]);

  // ---- the picture
  useEffect(() => {
    const view = picture.current = new Picture(stage.current, canvas.current, over.current, { page: setPage, hand: pull, place: () => placeOf(latest.current.settings) });
    const measure = () => {
      const el = root.current, box = stage.current;
      if (!el?.offsetWidth || !box) return;
      const tiny = el.offsetWidth < 500, width = box.offsetWidth, height = box.offsetHeight;
      setSmall(tiny);
      if (!width || !height) return;
      setArea((a) => (a.width === width && a.height === height ? a : { width, height }));
      view.resize(width, height, tiny);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root.current);
    observer.observe(stage.current); // the rows under it come and go
    document.fonts?.load?.('600 12px "Archivo Variable"').then(() => view.paint()).catch(() => {});
    return () => { observer.disconnect(); view.dispose(); picture.current = null; };
  }, [pull]);
  useEffect(() => { picture.current.follow(effectNode); return effectNode?.watch?.(setStatus); }, [effectNode]);
  useEffect(() => { picture.current.light(open && !old && !held ? lit : null); }, [lit, open, old, held]);
  const line = mode === 'song' && place?.song.clips.length ? 'song' : place?.song.openId;
  const words = useMemo(() => ({ was: t('room.kickWas'), bassUnder: t('room.bassUnder'), kickUnder: t('room.kickUnder'), kickWeak: t('room.kickWeak') }), [t]);
  const lower = rows?.song?.job?.by < 0, seen = useRef(null);
  useEffect(() => {
    const view = picture.current;
    if (reason || !take || !now || !dry) { view.show(null); return undefined; }
    const kick = kickPeaks(take), past = old && first, hits = (past ? first.dry : old ? dry : now).hits, answer = past ? first.found : found;
    const marked = hits.map((hit) => ({ ...hit, trouble: !hit.meets ? null : old ? (hit.over < UNDER ? 'under' : answer.settings.align && hit.push < -1 ? 'weak' : null) : (lower && hit.over < now.limits.over) || (now.over < UNDER && hit.over < UNDER) ? 'under' : null }));
    const top = (...lists) => Math.max(1e-6, ...lists.filter(Boolean).map((l) => l.reduce((a, b) => Math.max(a, b), 0))), was = !old && steps.kick && first ? first.kick : null;
    const scene = {
      hits: marked, words, kick: past ? first.kick : kick, kickWas: was, kickEnd: was && first.dry.hits[0] ? endOf(first.kick, first.dry.hits[0]) : 0, bass: (past ? first.dry : old ? dry : now).bass, bassWas: dry.bass,
      kickTop: top(kick, first?.kick), bassTop: top(dry.bass, now.bass, first?.dry.bass), given: !old && shown.depth > 0 ? shown.back * 1000 : 0, hands: !old && !tried,
      showCovered: old ? Boolean(answer.advice.shorten) : isCovered(now),
    };
    // The bars that tell most: where there is something to do, or else where the most was done
    const worth = (hit, i) => (hit.meets ? (scene.showCovered && hit.covered ? 100 : 0) + (hit.trouble ? 100 : 0) + Math.abs(hit.over - (dry.hits[i]?.over ?? hit.over)) + Math.max(0, hit.push - (dry.hits[i]?.push ?? hit.push)) : -1);
    let best = 0;
    hits.forEach((hit, i) => { if (worth(hit, i) > worth(hits[best], best) + 0.05) best = i; });
    view.open({ laid, bpm: place.song.bpm, line, key: sign }, hits[best]?.at ?? 0);
    const fresh = !told.has(status.take.found) && !steps.first && !settings.own && shown.depth > 0 && !usePlaybackStore.getState().isPlaying, last = seen.current;
    seen.current = { take, old, tried };
    if (fresh) { // first as it is, then the gaps open
      told.add(status.take.found);
      view.show({ ...scene, bass: dry.bass });
      const timer = setTimeout(() => view.show(scene, 900), 500);
      return () => clearTimeout(timer);
    }
    view.show(scene, last && (last.old !== old || last.take !== take) ? (last.old !== old ? 180 : 420) : 0);
    return undefined;
  }, [reason, take, now, dry, old, first, steps, words, shown, lower, found, tried, laid, status.take, place, line, sign, settings.own]);

  // ---- when the control went to another place by itself, that is seen
  const spot = placeOf(shown), lastSpot = useRef(null), makes = useRef(false);
  useEffect(() => {
    if (!ready || moving) return;
    const from = lastSpot.current;
    lastSpot.current = spot;
    if (makes.current && from !== null && !settings.own && Math.abs(spot - from) >= 0.02) { makes.current = false; setTrail([from, spot]); }
  }, [spot, ready, moving, settings.own]);

  // ---- what only this window hears
  useEffect(() => {
    const ears = listening.current = new Listening(effectNode, trackId, effect.id, () => { setHear('with'); setOld(false); setAlone(false); setTrial((now) => now && { ...now, on: 'own' }); });
    return () => ears.end();
  }, [effectNode, trackId, effect.id]);
  const gain = now?.gain ?? 1;
  useEffect(() => {
    const ears = listening.current;
    if (!old || reason) { ears.before(null); return; }
    const kicks = {};
    for (const s of [steps.sound, steps.kick]) for (const [id, values] of Object.entries(s?.made.before || {})) kicks[id] = { ...kicks[id], ...values };
    ears.before({ gain: steps.first ? 1 : gain, kicks, fader: steps.fader && !faderMoves ? { trackId, volume: steps.fader.made.fader.before } : null });
  }, [old, reason, steps, gain, faderMoves, trackId]);
  const kickIds = status.kicks.join();
  useEffect(() => { listening.current.only(alone && !reason ? [trackId, ...status.kicks.map((id) => status.candidates.find((c) => c.id === id)?.track).filter(Boolean)] : null); }, [alone, reason, trackId, kickIds]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Lets the song play the bars that are seen. Whether it had to be started. */
  const play = useCallback(async () => {
    const player = usePlaybackStore.getState();
    if (player.isPlaying) return false;
    await player.matchModeToWindow?.();
    const { playbackMode, jumpToStep, togglePlayPause } = usePlaybackStore.getState(), { status: s } = latest.current, spot = picture.current?.spotIn(playbackMode === 'song' ? 'song' : s.place?.song.openId);
    if (spot != null) await jumpToStep(spot * 4);
    await togglePlayPause();
    return true;
  }, []);
  const listen = useCallback((next) => {
    setHear(next);
    setOld(next !== 'with');
    if (next !== 'with') play().catch(() => listening.current?.end(true));
  }, [play]);
  // In turn: a bar as it was, a bar as it is
  useEffect(() => {
    if (hear !== 'turn') return undefined;
    let from = null;
    const timer = setInterval(() => {
      const beat = picture.current?.beat();
      if (beat === null || beat === undefined) return;
      const bar = Math.floor(beat / 4 + 0.02);
      if (from === null) from = bar;
      setOld((bar - from) % 2 === 0);
    }, 40);
    return () => clearInterval(timer);
  }, [hear]);

  // ---- what it can propose is made while nobody waits for it
  useEffect(() => (effectNode?.watch ? propose(effectNode) : undefined), [effectNode]);
  useEffect(() => { effectNode?.hold?.(trial ? suits.map((k) => k.take.id) : []); }, [effectNode, suits, trial]);
  useEffect(() => () => effectNode?.hold?.([], true), [effectNode]);

  /** How the song sounds before a step is made, for the picture and the words after it. */
  const memory = () => { const { steps: s, take: base } = latest.current; return s.first?.made.was?.sign === sign ? s.first.made.was : { sign, found: { settings: base.found.settings, advice: base.found.advice, state: base.found.state }, dry, kick: kickPeaks(base) }; };
  const quiet = () => { listening.current.end(true); setTrail(null); makes.current = true; };
  const does = {
    fader: ({ by }) => { const before = track?.volume ?? 0, was = memory(), command = moveFader(effect.id, trackId, by); note(command, { was, fader: { trackId, before, after: useMixerStore.getState().mixerTracks.find((q) => q.id === trackId)?.volume ?? 0 } }); },
    flip: () => change('flip', { flip: !settings.flip }, { flip: settings.flip }),
    compressor: () => switchOff(effect.id, trackId, status.compressor.id),
    shorten: async () => {
      const was = memory(), next = status.shorter || (await shorterKick(effectNode));
      if (!next) return;
      const list = useInstrumentsStore.getState().instruments, before = Object.fromEntries(Object.entries(next.change).map(([id, values]) => { const i = list.find((q) => q.id === id); return [id, Object.fromEntries(Object.keys(values).map((name) => [name, i?.[name]]))]; }));
      note(shortenKick(effect.id, next), { was, after: next.change, before });
    },
  };
  const press = async (job) => {
    if (busy) return;
    quiet();
    setBusy(job.does);
    try { await does[job.does](job); } catch (error) { console.warn('Dalgakıran could not do that:', error); } finally { setBusy(null); }
  };
  const undo = (what) => { quiet(); if (what === 'flip') change('flip', { flip: false }, { flip: true }); else if (steps[what]) takeOne(steps[what]); };

  // ---- another kick: heard in its place at once, kept only when somebody says so
  const other = useMemo(() => (ready && place ? changeable(place) : null), [ready, place, instruments]); // eslint-disable-line react-hooks/exhaustive-deps
  const tryKick = async (id) => {
    const next = suits.find((k) => k.id === id) || null;
    setTrial((q) => ({ ...q, on: next ? id : 'own' }));
    listening.current.kick(next && { instrumentId: trial.target.instrument.id, change: next.change });
    effectNode?.attempt?.(next);
    if (await play()) setTrial((q) => q && { ...q, playing: true });
  };
  const endTrial = useCallback((kept = false) => {
    const { trial: q } = latest.current;
    setBox(null);
    if (!q) return;
    setTrial(null);
    listening.current?.kick(null);
    if (!kept) effectNode?.attempt?.(null);
    if (q.playing) usePlaybackStore.getState().handleStop();
  }, [effectNode]);
  const settling = useRef(false); // what was kept goes on as it was tried until the song has been listened to with it
  const keepKick = () => {
    const { instrument } = trial.target, before = soundNow(trial.target), was = memory();
    makes.current = true;
    note(changeKick(effect.id, { instrumentId: instrument.id, change: tried.change }, before), { was, name: tried.name, after: { [instrument.id]: tried.change }, before: { [instrument.id]: before } });
    settling.current = true;
    endTrial(true);
  };
  const base = trial?.base;
  useEffect(() => {
    if (settling.current) { settling.current = false; effectNode?.attempt?.(null); }
    if (base && base !== status.take) endTrial();
  }, [status.take]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (settling.current) effectNode?.attempt?.(null); if (latest.current.trial?.playing) usePlaybackStore.getState().handleStop(); }, [effectNode]);
  const openKicks = () => { listening.current.end(true); setTrial({ base: status.take, target: other, on: 'own' }); setBox('kicks'); };
  const list = useMemo(() => {
    if (!trial) return NONE;
    const one = (peaks, hit) => (hit ? peaks.subarray(Math.round(hit.at / (trial.base.rate / 1000)), Math.round(hit.at / (trial.base.rate / 1000)) + 420) : null);
    return [{ id: 'own', name: null, peaks: one(kickPeaks(trial.base), trial.base.hits[0]) }, ...suits.map((k) => ({ id: k.id, name: k.name, peaks: one(kickPeaks(k.take), k.take.hits[0]) }))];
  }, [suits, trial?.base]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- small and large
  const panelId = `effect-${effect.id}`;
  const resizeTo = useCallback((on) => {
    const { panels, updatePanelState } = usePanelsStore.getState(), panel = panels[panelId];
    try { window.localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* it opens large next time */ }
    if (!panel) return;
    if (on) { setDetails(false); updatePanelState(panelId, { fullSize: panel.size && panel.size.width > 500 ? panel.size : null, size: SMALL }); } else updatePanelState(panelId, { size: panel.fullSize || FULL });
  }, [panelId]);
  useEffect(() => { const panel = usePanelsStore.getState().panels[panelId]; if (panel && !panel.size && remembered()) resizeTo(true); }, [panelId, resizeTo]);

  // ---- keys
  const lastKey = useRef(null);
  const nudge = (e) => {
    const d = { ArrowRight: 0.04, ArrowUp: 0.04, ArrowLeft: -0.04, ArrowDown: -0.04, PageUp: 0.15, PageDown: -0.15, Home: -1, End: 1 }[e.key];
    if (!d || !open || old || !take) return false;
    e.preventDefault();
    const at = placeOf(settings), proposed = placeOf(found.settings), next = Math.min(1, Math.max(0, at + d)), stop = (at - proposed) * (next - proposed) < 0 ? proposed : next, { depth: to, back } = settingsAt(stop, take), values = stop === proposed ? { own: false } : { depth: to, back, own: true };
    setTrail(null);
    // Presses in a row are one step
    if (lastKey.current && performance.now() - lastKey.current.time < 700) { lastKey.current.command.execute = () => put(values); lastKey.current.time = performance.now(); put(values); } else lastKey.current = { command: change('hand', values, backTo(settings)), time: performance.now() };
    return true;
  };
  const closeBox = () => { if (trial) endTrial(); else setBox(null); };
  const back = { undo: () => { closeBox(); quiet(); takeBack(effect.id); }, redo: () => { closeBox(); quiet(); bringBack(effect.id); } }, keys = {
    onEscape: () => { if (box) closeBox(); else frame?.onClose(); return true; },
    onKey: (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      if (e.target.classList?.contains('room-range')) { if (nudge(e)) return true; if (e.key === 'Backspace' || e.key === 'Delete') { asFound(); return true; } }
      if (e.key.toLowerCase() === 'b' && !e.repeat && !box && open) { listen(hear === 'with' ? 'without' : 'with'); return true; }
      return false;
    },
  };
  usePlateKeys(root, back, keys);
  // Of a slider or a check box the studio's own shortcuts hear nothing
  const inInput = (e) => {
    if (e.target.tagName !== 'INPUT') return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); keys.onEscape(); } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); back[e.shiftKey ? 'redo' : 'undo'](); } else keys.onKey(e);
  };

  // ---- words
  const say = (l) => t(l[0], l[1]), text = (row) => row.text.map(say).join(' '), kicks = status.kicks.map((id) => status.candidates.find((c) => c.id === id)?.name).filter(Boolean).join(' + '), kickName = steps.sound ? suitName(steps.sound, t) : kicks;
  const summary = box === 'kicks' ? (tried ? ['room.trying', { name: tried.name }] : ['room.choose']) : old || hear !== 'with' ? [old ? 'room.hearOld' : 'room.hearNew'] : !open ? null : jobs ? [jobs > 1 ? 'room.jobs' : 'room.job', { count: jobs }] : settings.own ? ['room.differs'] : ['room.ready'];
  const mark = box === 'kicks' || hear !== 'with' ? 'info' : jobs ? 'job' : settings.own ? 'info' : 'done', given = open && !old && shown.depth > 0, L = lanes(area.width, area.height, small), proposed = found ? placeOf(found.settings) : 0;
  const channel = track?.name || t('room.bass'), away = old || Boolean(tried);
  const Row = (moment, row, extra) => row && (!details || moment === 'hit') && (
    <section key={moment} className={`room-row${lit === moment ? ' is-lit' : ''}`} data-moment={moment} data-job={row.job ? '' : undefined} onPointerEnter={() => setLit(moment)} onPointerLeave={() => setLit(null)}>
      <h3>{t(`room.when.${moment}`)}</h3>
      <div className="room-line">
        <i className="room-mark" data-mark={row.mark} aria-hidden="true" /><p>{text(row)}</p>
        {moment === 'hit' && settings.own && <button type="button" className="room-plain" disabled={away} onClick={asFound}>{t('room.asFound')}</button>}
        {row.job && <button type="button" className="room-job" disabled={away || Boolean(busy)} onClick={() => press(row.job)}>{busy === row.job.does ? t('room.busy') : say(row.job.title)}</button>}
        {row.back && <button type="button" className="room-plain" disabled={away} onClick={() => undo(row.back)}>{t('room.undo')}</button>}
      </div>
      {extra}
    </section>
  );
  const knob = (at) => `calc(12px + ${at} * (100% - 24px))`;

  return (
    <div ref={root} className={`room${small ? ' is-small' : ''}${area.width > 760 ? ' is-large' : ''}`} tabIndex={-1} role="group" aria-label={t('room.name')} data-away={away || undefined} data-type={definition.type} onKeyDown={inInput}>
      <header className="fp-drag" onDoubleClick={(e) => { if (!e.target.closest('.fp-nodrag')) frame?.onMaximize(); }}>
        <button type="button" className="room-icon fp-nodrag" aria-pressed={!p.bypass} title={t(p.bypass ? 'plate.on' : 'plate.bypass')} onClick={p.toggleBypass}><Power size={15} strokeWidth={2.2} /></button>
        <h2>{t('room.name')}</h2>
        <p className="room-why">{!small && !tried && t('room.why')}</p>
        {summary && !small && <p className="room-summary" role="status"><i className="room-mark" data-mark={mark} aria-hidden="true" />{say(summary)}</p>}
        {small && open && <button type="button" className="room-hear fp-nodrag" aria-pressed={!old} title={t('room.hearHint')} onClick={() => listen(old ? 'with' : 'without')}>{t(old ? 'room.without' : 'room.with')}</button>}
        <button type="button" className="room-icon fp-nodrag" title={t(small ? 'room.large' : 'room.small')} onClick={() => resizeTo(!small)}><Minus size={16} /></button>
        {frame && <button type="button" className="room-icon fp-nodrag" title={t('plate.close')} onClick={frame.onClose}><X size={16} /></button>}
      </header>

      <div className="room-picture" hidden={Boolean(reason) && reason.why !== 'listening'}>
        <div className="room-heads">
          <div className="room-pages">
            <button type="button" className="fp-nodrag" disabled={!page.many} aria-label={t('room.barsBack')} onClick={() => picture.current.turn(picture.current.at - 1)}><ChevronLeft size={14} /></button>
            <span>{t(page.to > page.from ? 'room.bars' : 'room.bar', page)}</span>
            <button type="button" className="fp-nodrag" disabled={!page.many} aria-label={t('room.barsOn')} onClick={() => picture.current.turn(picture.current.at + 1)}><ChevronRight size={14} /></button>
          </div>
          <div className="room-head" style={{ height: L.kick.h + L.gap.h }}>
            <div><b className="is-kick">Kick</b>
              {open && steps.sound && !box ? <button type="button" className="room-tiny" disabled={away} onClick={() => undo('sound')}>{t('room.ownBack')}</button>
                : open && other && (suits.length > 0 || seeking) ? <button type="button" className="room-tiny" disabled={old} aria-haspopup="dialog" aria-expanded={box === 'kicks'} onClick={() => (box ? closeBox() : openKicks())}>{t('room.other')}</button> : null}
            </div>
            {kickName && (status.candidates.length ? <button type="button" className="room-from" title={kickName} disabled={old} aria-haspopup="dialog" aria-expanded={box === 'channels'} aria-label={`${t('room.whom')} ${kickName}`} onClick={() => (box ? closeBox() : setBox('channels'))}><span>{tried ? tried.name : kickName}</span><ChevronDown size={12} /></button> : <span className="room-from">{kickName}</span>)}
          </div>
          <div className="room-head">
            <b className="is-bass">{t('room.bassName')}</b><span className="room-from" title={channel}>{channel}</span>
            {given && <span className="room-key"><i aria-hidden="true" />{t('room.given')}</span>}
          </div>
        </div>
        <div ref={stage} className="room-stage fp-nodrag"
          onPointerDown={(e) => { if (e.button) return; if (picture.current.down(e)) setHeld(true); root.current.focus({ preventScroll: true }); }} onPointerMove={(e) => picture.current.move(e)} onPointerUp={(e) => { picture.current.up(e); setHeld(false); }} onPointerCancel={(e) => { picture.current.up(e); setHeld(false); }} onPointerLeave={() => picture.current?.leave()} onDoubleClick={asFound}>
          <canvas ref={canvas} role="img" aria-label={open ? t('room.picture', { words: Object.values(rows).map(text).join(' ') }) : t('room.name')} />
          <canvas ref={over} aria-hidden="true" />
          {small && open && <><span className="room-corner is-kick">Kick</span><span className="room-corner is-bass">{t('room.bassName')}</span></>}
        </div>
      </div>

      {open && (
        <div className="room-rows">
          {status.lost && kicks && !small && <p className="room-lost">{t('room.lost', { name: kicks })}</p>}
          {Row('hit', rows.hit, (
            <div className="room-axis" onContextMenu={(e) => openAutomationMenu(e, target, settings.depth)}>
              <span className="is-bass">{t('room.bassFirst')}</span>
              <div className="room-track">
                <i className="room-tick" style={{ left: knob(proposed) }} aria-hidden="true" />
                {trail && <i className="room-trail" style={{ left: knob(Math.min(...trail)), width: `calc(${Math.abs(trail[1] - trail[0])} * (100% - 24px) - 13px)`, marginLeft: trail[1] < trail[0] ? 13 : 0 }} aria-hidden="true" />}
                <input type="range" className="room-range fp-nodrag" min="0" max="100" step="1" value={Math.round(spot * 100)} disabled={away} data-none={shown.depth === 0 || undefined} aria-label={t('room.question')} aria-valuetext={say(placeWords({ settings: shown, now, found }))}
                  onChange={(e) => pull(e.target.value / 100, false)} onPointerUp={(e) => { if (grab.current) pull(e.target.value / 100, true); }} onBlur={(e) => { if (grab.current) pull(e.target.value / 100, true); }} onDoubleClick={asFound} />
                <span className="room-proposed" style={{ left: knob(proposed), transform: `translateX(${proposed < 0.1 ? '-6px' : proposed > 0.93 ? 'calc(-100% + 6px)' : '-50%'})` }}>{t(found.settings.depth ? (trail ? 'room.proposedNew' : 'room.proposed') : 'room.proposedNone')}</span>
              </div>
              <span className="is-kick">{t('room.kickFirst')}</span>
            </div>
          ))}
          {Row('after', rows.after)}
          {Row('song', rows.song)}
          {details && (
            <div className="room-details">
              <label>{t('room.much')}<output>{shown.depth ? U.db.show(shown.depth) : t('room.nothing')}</output><input type="range" min="0" max={MOST} step="0.5" value={shown.depth} disabled={away} onChange={(e) => hand({ depth: +e.target.value, back: settings.back }, false)} onPointerUp={() => grab.current && hand({ depth: latest.current.settings.depth, back: latest.current.settings.back }, true)} onKeyUp={() => grab.current && hand({ depth: latest.current.settings.depth, back: latest.current.settings.back }, true)} /></label>
              <label>{t('room.back')}<output>{t('room.seconds', { value: (Math.round(shown.back * 100) / 100).toLocaleString(locale) })}</output><input type="range" min="0.05" max="0.5" step="0.005" value={shown.back} disabled={away} onChange={(e) => hand({ depth: settings.depth, back: +e.target.value }, false)} onPointerUp={() => grab.current && hand({ depth: latest.current.settings.depth, back: latest.current.settings.back }, true)} onKeyUp={() => grab.current && hand({ depth: latest.current.settings.depth, back: latest.current.settings.back }, true)} /></label>
              <p>{t(now.over >= 0 ? 'room.measuredOver' : 'room.measuredUnder', { by: Math.abs(Math.round(now.over * 10) / 10).toLocaleString(locale) })} {t(shown.align ? 'room.measuredTurned' : 'room.measuredWeak', { before: dry.eaten, count: now.eaten })}</p>
            </div>
          )}
          {small && !jobs && <p className="room-summary" role="status"><i className="room-mark" data-mark={mark} aria-hidden="true" />{say(summary)}</p>}
        </div>
      )}
      {open && !small && (
        <div className="room-listen" role="group" aria-label={t('room.listen')}>
          <b>{t('room.listen')}</b>
          <div className="room-ways" role="radiogroup" aria-label={t('room.listen')} onKeyDown={(e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); const ways = ['without', 'with', 'turn'], next = ways[(ways.indexOf(hear) + d + 3) % 3]; listen(next); e.currentTarget.querySelector(`[data-way=${next}]`)?.focus(); }}>
            {['without', 'with', 'turn'].map((way) => <button key={way} type="button" role="radio" data-way={way} aria-checked={hear === way} data-now={hear === 'turn' && way === (old ? 'without' : 'with') ? '' : undefined} tabIndex={hear === way ? 0 : -1} title={t(`room.${way}Hint`)} onClick={() => listen(way)}>{way === 'turn' && <ArrowLeftRight size={13} aria-hidden="true" />}{t(`room.${way}`)}</button>)}
          </div>
          <label className="room-alone"><input type="checkbox" role="switch" checked={alone} onChange={(e) => { setAlone(e.target.checked); if (e.target.checked) play().catch(() => {}); }} /><i aria-hidden="true" />{t('room.alone')}</label>
          <button type="button" className="room-more" aria-expanded={details} onClick={() => setDetails(!details)}>{t(details ? 'room.less' : 'room.more')}</button>
        </div>
      )}
      {!open && (
        <div className="room-reason" role="status">
          <b>{t(reason ? reason.title[0] : 'room.none.listening')}</b><p>{t(reason ? reason.text[0] : 'room.noneText.listening')}</p>
          <div>
            {reason?.does === 'on' && <button type="button" className="room-plain" onClick={p.toggleBypass}>{t('room.on')}</button>}
            {reason?.does === 'first' && <button type="button" className="room-job" onClick={() => moveFirst(effect.id, trackId)}>{t('room.first')}</button>}
            {reason?.does === 'choose' && <button type="button" className={reason.why === 'alone' || reason.why === 'mixed' ? 'room-job' : 'room-plain'} aria-haspopup="dialog" onClick={() => setBox('channels')}>{t('room.pick')}</button>}
            {reason?.does === 'move' && reason.basses.map((bass) => <button key={bass.id} type="button" className="room-job" disabled={Boolean(busy)} onClick={() => { setBusy('move'); moveTo(effect.id, trackId, bass.id, openThere); }}>{t('room.moveTo', { name: bass.name })}</button>)}
          </div>
        </div>
      )}
      {box === 'channels' && <KickChannels status={status} chosen={settings.kicks} onClose={() => setBox(null)} onDone={(ids) => { const next = [...ids].sort().join() === [...settings.found].sort().join() ? [] : ids; setBox(null); if (next.join() !== settings.kicks.join()) change('hand', { kicks: next }, { kicks: settings.kicks }); }} />}
      {box === 'kicks' && trial && <OtherKicks list={list} on={trial.on} seeking={seeking} name={status.candidates.find((c) => c.id === trial.target.id)?.name || trial.target.instrument.name} onTry={tryKick} onKeep={keepKick} onClose={() => endTrial()} />}
    </div>
  );
}

/** What a changed kick is called now. */
function suitName({ made }, t) { return made.name || t('room.anotherKick'); }
/** Its window goes where it went. */
function openThere(effectId, trackId) {
  const there = useMixerStore.getState().mixerTracks.find((q) => q.id === trackId), fx = there?.insertEffects.find((q) => q.id === effectId), { panels, togglePluginPanel } = usePanelsStore.getState();
  if (fx && !panels[`effect-${effectId}`]?.isOpen) togglePluginPanel(fx, there);
}
