import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Minus, Power, X } from 'lucide-react';
import '@fontsource-variable/archivo/wdth.css';
import '../kit/kit.css';
import './makeRoom.css';
import { openAutomationMenu } from '@/components/automation/openMenu';
import { WindowFrameContext } from '@/components/layout/WindowFrameContext';
import { useHeard } from '@/lib/automation/heard';
import { targetOf } from '@/lib/automation/targets';
import { bringBack, canShorten, changeKick, changeable, lastStep, moveFader, openHelp, putKick, shortenKick, shorterKick, step, suitingKicks, switchOff, takeBack } from '@/lib/audio/effects/make-room/advice';
import { engine } from '@/lib/audio/effects/make-room/engine';
import { MOST, clean } from '@/lib/audio/effects/make-room/settings';
import { useLocale } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { usePlugin } from '../kit';
import { U } from '../kit/units';
import { usePlateKeys } from '../kit/usePlateKeys';
import { drawKick } from './Scene';
import { Tide } from './Tide';
import { REASONS, handleWords, trouble, wordsFor } from './words';

const FULL = { width: 720, height: 440 };
const SMALL = { width: 330, height: 202 };
const KEY = 'dawg-room-small';
const remembered = () => { try { return window.localStorage.getItem(KEY) === '1'; } catch { return false; } };
const told = new WeakSet(); // answers whose story was shown
const made = new WeakMap(); // answer -> { shorter, suits }: promises, made once
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The kicks it listens to, and all the others it could. */
function Kicks({ status, chosen, onChoose, onClose }) {
  const { t } = useLocale(), box = useRef(null), { candidates, kicks } = status;
  useEffect(() => {
    const away = (e) => { if (!box.current?.contains(e.target) && !e.target.closest?.('.room-whom')) onClose(); };
    window.addEventListener('pointerdown', away, true);
    box.current?.querySelector('button')?.focus({ preventScroll: true });
    return () => window.removeEventListener('pointerdown', away, true);
  }, [onClose]);
  const flip = (id) => { const next = candidates.map((c) => c.id).filter((c) => (c === id ? !kicks.includes(c) : kicks.includes(c))); if (next.length) onChoose(next); };
  const move = (e) => { const dir = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!dir) return; e.preventDefault(); e.stopPropagation(); const all = [...box.current.querySelectorAll('button')]; all[(all.indexOf(document.activeElement) + dir + all.length) % all.length].focus(); };
  return (
    <div ref={box} className="room-kicks fp-nodrag" role="menu" aria-label={t('room.whom')} onKeyDown={move}>
      <button type="button" role="menuitemcheckbox" aria-checked={!chosen.length} onClick={() => onChoose([])}><Check size={14} />{t('room.byItself')}</button>
      {[...candidates].sort((a, b) => b.kick - a.kick || b.level - a.level).map((c) => (
        <button key={c.id} type="button" role="menuitemcheckbox" aria-checked={kicks.includes(c.id)} onClick={() => flip(c.id)}><Check size={14} />{c.name}</button>
      ))}
    </div>
  );
}

function Shelf({ list, kept, tide, name, onTry, onKeep, onClose, line }) {
  const { t } = useLocale(), root = useRef(null);
  useEffect(() => {
    engine().then((e) => root.current?.querySelectorAll('canvas').forEach((canvas, i) => {
      const { take } = list[i], hit = take?.hits[Math.min(take.hits.length - 1, tide.current?.shown ?? 0)];
      if (hit) drawKick(canvas, e.kickLine(e.padded(take.kick, take.rate), hit.at, take.rate, take.low));
    })).catch(() => {});
  }, [list, tide]);
  return (
    <div className="room-shelf fp-nodrag">
      <div><p className="room-title">{t('room.shelf')}</p><p className="room-text" role="status">{line}</p></div>
      <div ref={root} className="room-shelf-kicks" role="group" aria-label={t('room.shelf')}>
        {list.map((kick) => (
          <button key={kick.id} type="button" aria-label={kick.name || name} title={kick.name || name} aria-pressed={kick.id === kept} onPointerEnter={(e) => e.pointerType !== 'touch' && onTry(kick.id)} onPointerLeave={() => onTry(null)}
            onFocus={(e) => e.target.matches(':focus-visible') && onTry(kick.id)} onClick={() => onKeep(kick.id)}><canvas width="128" height="104" /></button>
        ))}
      </div>
      <button type="button" className="room-done" onClick={onClose}>{t('room.done')}</button>
    </div>
  );
}

export default function MakeRoomUI(props) {
  const { effect, effectNode, trackId, definition } = props;
  const p = usePlugin(props), { t, locale } = useLocale(), frame = useContext(WindowFrameContext);
  const root = useRef(null), canvas = useRef(null), tide = useRef(null), latest = useRef({});
  const settings = useMemo(() => clean(effect.settings), [effect.settings]);
  const [status, setStatus] = useState({ state: 'listening', kicks: [], candidates: [] });
  const [heard, setHeard] = useState({});
  const [size, setSize] = useState({ scale: 1, w: FULL.width, h: FULL.height });
  const [small, setSmall] = useState(false);
  const [before, setBefore] = useState(false);
  const [story, setStory] = useState(false);
  const [held, setHeld] = useState(false);
  const [page, setPage] = useState(0); // the passage or the hit in it has changed
  const [choosing, setChoosing] = useState(false);
  const [shorter, setShorter] = useState(null);
  const [suits, setSuits] = useState([]);
  const [seeking, setSeeking] = useState(false);
  const [shelf, setShelf] = useState(null); // { list, kept, trying }
  const [busy, setBusy] = useState(false);
  const mode = usePlaybackStore((s) => s.playbackMode), bpm = usePlaybackStore((s) => s.bpm) || 120;

  // ---- what is shown: the song, or a kick that is being tried
  const kickOnTrial = shelf?.list.find((k) => k.id === (shelf.trying ?? shelf.kept)), onTrial = kickOnTrial && kickOnTrial.id !== shelf.playing ? kickOnTrial : null;
  const take = onTrial?.take || status.take || null, { place } = status, ready = status.state === 'ready' && Boolean(take);
  const current = useMemo(() => (onTrial ? { ...settings, ...onTrial.settings, ...(settings.own && { depth: settings.depth, back: settings.back }) } : settings), [onTrial, settings]);
  const target = targetOf(p.place('depth'), { label: t('room.much'), min: 0, max: MOST, unit: U.db }), depth = useHeard(target, current.depth);
  const shown = useMemo(() => ({ depth: held ? current.depth : depth, back: current.back, top: current.top, bottom: current.bottom, hit: current.hit, align: current.align }), [current, depth, held]);
  latest.current = { settings, status, take, shelf, t, size, before };

  const put = useCallback((values) => useMixerStore.getState().handleMixerEffectChange(trackId, effect.id, values), [trackId, effect.id]);
  /** One step on the list of the studio: what it was, what it is now. */
  const change = useCallback((does, now, then) => step(effect.id, does, () => put(now), () => put(then)), [effect.id, put]);
  const backTo = (s) => ({ own: s.own, ...(s.own && { depth: s.depth, back: s.back }) });
  const grab = useRef(null);
  const hand = useCallback((values, done) => {
    grab.current ||= backTo(latest.current.settings);
    if (tide.current) tide.current.touched = true;
    if (!done) { put({ ...values, own: true }); return; }
    const then = grab.current;
    grab.current = null;
    change('hand', { ...values, own: true }, then);
  }, [change, put]);

  // ---- the picture
  useEffect(() => {
    const view = tide.current = new Tide(root.current, canvas.current, {
      hand, heard: setHeard, page: () => setPage((n) => n + 1),
      placed: ({ x, y }) => { const el = root.current?.querySelector('.room-handle'), at = root.current?.querySelector('.room-value'); if (el) el.style.transform = `translate(${x}px, ${y}px)`; if (at) at.style.transform = `translate(${Math.min(latest.current.size.w - 150, x + 26)}px, ${Math.min(320, Math.max(96, y - 15))}px)`; },
    });
    const measure = () => { const el = root.current; if (!el?.offsetWidth) return; setSize(view.resize(el.offsetWidth, el.offsetHeight)); setSmall(el.offsetWidth < 500); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root.current);
    document.fonts?.load?.('650 15px "Archivo Variable"').then(() => { view.dirty = true; }).catch(() => {});
    return () => { observer.disconnect(); view.dispose(); tide.current = null; };
  }, [hand]);
  useEffect(() => { tide.current.follow(effectNode); return effectNode?.watch?.(setStatus); }, [effectNode]);
  const line = mode === 'song' && place?.song.clips.length ? 'song' : place?.song.openId;
  useEffect(() => { if (ready && place) tide.current.show({ take, settings: shown, laid: place.laid, bpm: place.song.bpm, line, hands: !shelf || !shelf.trying }); }, [ready, take, shown, place, line, shelf]);
  useEffect(() => { setHeard({}); }, [take]);
  useEffect(() => { Object.assign(tide.current, { small, dirty: true, words: { kick: t('room.kick'), bass: t('room.bass'), bassUnder: t('room.bassUnder'), kickUnder: t('room.kickUnder') } }); }, [t, small]);
  // First the trouble, then the water goes back
  useEffect(() => {
    const { found } = status.take || {};
    if (!found || told.has(found)) return undefined;
    told.add(found);
    if (settings.own || usePlaybackStore.getState().isPlaying || !(found.settings.depth > 0 || found.settings.align > 0)) return undefined;
    setStory(true);
    const timer = setTimeout(() => setStory(false), 1500);
    return () => { clearTimeout(timer); setStory(false); };
  }, [status.take]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { tide.current.setStory(story); }, [story]);

  // ---- before: as loud as after
  const gain = heard.whole?.gain ?? 1;
  useEffect(() => { effectNode?.port?.postMessage({ type: 'before', on: before, gain }); tide.current.setBefore(before); }, [effectNode, before, gain]);
  useEffect(() => () => effectNode?.port?.postMessage({ type: 'before', on: false }), [effectNode]);
  const toggleBefore = () => { if (!ready || !take.both.length) return; setStory(false); setBefore(!before); };

  // ---- what it can propose is made while nobody waits for it
  const main = status.take;
  useEffect(() => openHelp(), []);
  useEffect(() => {
    setShorter(null);
    setSuits([]);
    if (!main || !effectNode || status.state !== 'ready' || !main.both.length) return undefined;
    let away = false, timer = null, tries = 0;
    const seek = main.found.state !== 'fine' && Boolean(changeable(status.place));
    setSeeking(seek);
    const work = async () => {
      if (!made.has(main)) made.set(main, {});
      const own = made.get(main);
      try {
        own.shorter ||= shorterKick(effectNode);
        if (seek) own.suits ||= suitingKicks(effectNode, (list) => { if (!away) setSuits(list); });
        await Promise.all([own.shorter.then((found) => { if (!away) setShorter(found); }), own.suits?.then((list) => { if (!away) { setSuits(list); setSeeking(false); } })]);
      } catch (error) {
        made.delete(main);
        if (away) return;
        if (tries++ < 2) { timer = setTimeout(work, 1000); return; }
        setSeeking(false);
        console.warn('Yer aç has no proposal:', error);
      }
    };
    timer = setTimeout(work, 500);
    return () => { away = true; clearTimeout(timer); setSeeking(false); };
  }, [main, effectNode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Those that are found later join the shelf
  useEffect(() => { setShelf((now) => (now && !now.closing && now.base === main && suits.some((k) => !now.list.includes(k)) ? { ...now, list: [...now.list, ...suits.filter((k) => !now.list.includes(k))] } : now)); }, [suits, main]);
  const shelved = shelf?.list;
  useEffect(() => { effectNode?.hold?.([...suits, ...(shelved || [])].map((k) => k.take.id)); }, [effectNode, suits, shelved]);
  useEffect(() => () => { effectNode?.hold?.([], true); if (latest.current.status.take) made.delete(latest.current.status.take); }, [effectNode]);

  const press = async (offer) => {
    setStory(false);
    if (offer.does === 'fader') moveFader(effect.id, trackId, offer.by);
    else if (offer.does === 'flip') change('flip', { flip: !settings.flip }, { flip: settings.flip });
    else if (offer.does === 'compressor') switchOff(effect.id, trackId, status.compressor.id);
    else if (offer.does === 'shorten') {
      setBusy(true);
      try { const next = shorter || (await made.get(main)?.shorter) || (await shorterKick(effectNode)); if (next) shortenKick(effect.id, next); } finally { setBusy(false); }
    }
  };

  // ---- the shelf: a kick is heard where the pointer rests
  const started = useRef(false), ending = useRef(0);
  const tryKick = useCallback((id) => {
    const { shelf: now } = latest.current;
    if (!now) return;
    const next = now.list.find((k) => k.id === (id ?? now.kept));
    if ((now.trying ?? null) === (id ?? null)) return;
    setShelf({ ...now, trying: id });
    putKick(now.instrumentId, next.change);
    effectNode?.attempt?.(next.id === now.playing ? null : next);
    const { isPlaying, togglePlayPause, handleStop } = usePlaybackStore.getState();
    clearTimeout(ending.current);
    // From one kick to the next the song plays on
    if (id && !isPlaying && !started.current) { started.current = true; togglePlayPause(); } else if (!id && started.current) ending.current = setTimeout(() => { started.current = false; handleStop(); }, 150);
  }, [effectNode]);
  const openShelf = () => {
    const { trackId: kickTrack, instrument } = changeable(status.place);
    const own = { id: 'own', name: null, take: main, settings: main.found.settings, change: { url: instrument.url, audioBuffer: instrument.audioBuffer, assetId: instrument.assetId ?? null, gain: instrument.gain ?? 1, sampleStart: instrument.sampleStart ?? 0, sampleEnd: instrument.sampleEnd ?? 1, reverse: Boolean(instrument.reverse) } };
    setStory(false);
    setShelf({ base: main, list: [own, ...suits], kept: 'own', playing: 'own', trying: null, instrumentId: instrument.id, trackId: kickTrack });
  };
  const keepKick = (id) => {
    if (id === shelf.kept) return;
    if (shelf.kept !== 'own') takeBack(effect.id);
    const next = shelf.list.find((k) => k.id === id);
    if (id !== 'own') changeKick(effect.id, { instrumentId: shelf.instrumentId, change: next.change }, shelf.list[0].change);
    setShelf({ ...shelf, kept: id });
  };
  const closeShelf = useCallback(() => { tryKick(null); setShelf((now) => now && { ...now, closing: true }); }, [tryKick]);
  // What was kept is heard as it was tried until the song has been listened to with it
  useEffect(() => {
    if (!shelf) return;
    const next = !shelf.closing && shelf.trying && shelf.trying !== shelf.kept ? shelf.list.find((k) => k.id === shelf.trying) : null;
    setShelf(shelf.closing ? null : { ...shelf, playing: shelf.kept });
    effectNode?.attempt?.(next);
  }, [main]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (shelf?.closing && shelf.kept === shelf.playing) { setShelf(null); effectNode?.attempt?.(null); } }, [shelf, effectNode]);
  useEffect(() => () => { const { shelf: now } = latest.current; if (now) { putKick(now.instrumentId, now.list.find((k) => k.id === now.kept).change); effectNode?.attempt?.(null); } clearTimeout(ending.current); if (started.current) usePlaybackStore.getState().handleStop(); }, [effectNode]);

  // ---- words
  const often = useMemo(() => { const g = take?.hits.map((h) => h.gap).sort((a, b) => a - b) || []; return g[Math.floor(g.length * 0.1)] || 1; }, [take]);
  const measured = heard.whole || heard.part || null, last = lastStep(effect.id), changed = Boolean(last && last.does !== 'hand');
  const kicks = status.kicks.map((id) => status.candidates.find((c) => c.id === id)?.name).filter(Boolean).join(' + ');
  const say = (l) => t(l[0], l[1]), said = useMemo(() => {
    if (p.bypass) return { title: ['room.off'], text: [['room.offText']] };
    if (!ready) { const why = REASONS.includes(status.state) ? status.state : 'listening'; return { title: [`room.none.${why}`], text: [[`room.noneText.${why}`]] }; }
    if (story) return { title: [trouble(take.found)], text: [] };
    const both = status.compressor && status.kicks.includes(status.compressor.source);
    return wordsFor({ found: take.found, heard: measured, settings: shown, own: settings.own, can: { shorten: canShorten(status.place) && shorter !== undefined }, often, before, changed, compressor: both, locale });
  }, [p.bypass, ready, status, story, take, measured, shown, settings.own, shorter, often, before, changed, locale]);
  const quiet = held || before || story || p.bypass, offer = quiet ? null : said.offer, meets = ready && take.both.length > 0;
  const differs = settings.own && main && !same([settings.depth, settings.back], [main.found.settings.depth, main.found.settings.back]);
  const back = quiet ? null : differs ? 'room.asFound' : last ? { shorten: 'room.back.kick', kick: 'room.back.kick', sound: 'room.back.sound', fader: 'room.back.fader', flip: 'room.back.flip', compressor: 'room.back.compressor' }[last.does] : null;
  const asFound = () => { if (settings.own && !before) change('hand', { own: false }, backTo(settings)); };
  const names = status.lost && kicks ? [['room.lost', { name: kicks }]] : [], value = handleWords(shown, locale);
  const net = before || story ? null : heard.whole;

  // ---- small and large
  const panelId = `effect-${effect.id}`;
  const resizeTo = useCallback((on) => {
    const { panels, updatePanelState } = usePanelsStore.getState(), panel = panels[panelId];
    try { window.localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* it opens large next time */ }
    if (!panel) return;
    if (on) { setChoosing(false); updatePanelState(panelId, { fullSize: panel.size && panel.size.width > 500 ? panel.size : null, size: SMALL }); } else updatePanelState(panelId, { size: panel.fullSize || FULL });
  }, [panelId]);
  useEffect(() => { const panel = usePanelsStore.getState().panels[panelId]; if (panel && !panel.size && remembered()) resizeTo(true); }, [panelId, resizeTo]);

  const nudge = (e) => {
    const k = e.shiftKey ? 4 : 1, d = { ArrowDown: [0.5, 0], ArrowUp: [-0.5, 0], ArrowRight: [0, 0.01], ArrowLeft: [0, -0.01] }[e.key];
    if (!d || !meets || before) return false;
    e.preventDefault();
    const values = { depth: Math.min(MOST, Math.max(0, +(settings.depth + d[0] * k).toFixed(1))), back: Math.min(0.5, Math.max(0.06, +(settings.back + d[1] * k).toFixed(3))), own: true }, before1 = lastStep(effect.id);
    tide.current.touched = true;
    // Presses in a row are one step
    if (before1?.key && performance.now() - before1.key < 700) { before1.execute = () => put(values); before1.key = performance.now(); put(values); } else change('hand', values, backTo(settings)).key = performance.now();
    return true;
  };
  usePlateKeys(root, { undo: () => takeBack(effect.id), redo: () => bringBack(effect.id) }, {
    onEscape: () => { if (choosing) setChoosing(false); else if (shelf) closeShelf(); else frame?.onClose(); return true; },
    onKey: (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      if (e.target.closest?.('.room-handle') && nudge(e)) return true;
      if (e.key.toLowerCase() === 'b' && !e.repeat && !choosing) { toggleBefore(); return true; }
      return false;
    },
  });

  const islands = ready ? tide.current?.view?.take === take ? tide.current.page() : null : null;
  return (
    <div ref={root} className={`room${small ? ' is-small' : ''}${held ? ' is-held' : ''}`} tabIndex={-1} role="group" aria-label={t('room.name')} data-bypass={p.bypass || undefined} data-page={page}
      onPointerDown={(e) => { if (e.button || e.target.closest('button, .room-kicks, .room-shelf, header')) return; if (tide.current.down(e)) { setStory(false); setHeld(true); root.current.querySelector('.room-handle')?.focus({ preventScroll: true }); } else root.current.focus({ preventScroll: true }); }}
      onPointerMove={(e) => tide.current.move(e)} onPointerUp={(e) => { tide.current.up(e); setHeld(false); }} onPointerCancel={(e) => { tide.current.up(e); setHeld(false); }} onLostPointerCapture={(e) => { tide.current?.up(e); setHeld(false); }}
      onDoubleClick={(e) => !e.target.closest('button, header, .room-shelf') && asFound()} onContextMenu={(e) => meets && !e.target.closest('header, .room-shelf') && openAutomationMenu(e, target, settings.depth)}>
      <canvas ref={canvas} aria-hidden="true" />
      <div className="room-stage" style={{ width: size.w, height: size.h, transform: `scale(${size.scale})` }}>
        {meets && !small && islands && (
          <div role="group" aria-label={t('room.hits')}>
            {islands.hits.map((i, n) => {
              const { at, gap } = take.hits[i], x = 16 + ((at - islands.from) / (islands.to - islands.from)) * (size.w - 32), v = heard.part?.hits[n];
              const words = t('room.hit', { n: n + 1 }) + (take.both.includes(i) && Number.isFinite(v?.over) ? `: ${t(v.over >= 0 ? 'room.hitOver' : 'room.hitUnder', { by: Math.abs(Math.round(v.over)) })}${v.push < -1 ? t('room.hitEaten') : ''}` : '');
              return <button key={i} type="button" tabIndex={-1} className="room-island fp-nodrag" title={words} aria-label={words} style={{ left: x - 3, width: Math.max(6, Math.min(24, ((gap * take.rate) / (islands.to - islands.from)) * (size.w - 32))) }} onClick={() => { setStory(false); tide.current.pick(i); }} />;
            })}
          </div>
        )}
        {meets && !before && !story && !p.bypass && (
          <div className="room-handle fp-nodrag" role="slider" tabIndex={0} aria-label={t('room.handle')} aria-valuemin={0} aria-valuemax={MOST} aria-valuenow={shown.depth} aria-valuetext={say(value)} />
        )}
        {held && <output className="room-value">{say(value)}</output>}
        {!shelf && (
          <div className="room-words">
            <p className="room-title" role="status">{say(said.title)}</p>
            {!small && <p className="room-text">{[...names, ...(held ? said.text.slice(0, 1) : said.text)].map(say).join(' ')}</p>}
          </div>
        )}
        {!shelf && !small && (
          <div className="room-actions fp-nodrag">
            {back && <button type="button" className="room-link" onClick={() => (differs ? asFound() : takeBack(effect.id))}>{t(back)}</button>}
            {offer && <button type="button" className="room-offer" disabled={busy} onClick={() => press(offer)}>{busy ? t('room.busy') : say(offer.title)}</button>}
            {offer?.note && <small>{say(offer.note)}</small>}
            {!quiet && ready && suits.length > 0 && <button type="button" className="room-link" onClick={openShelf}>{t('room.choose')}</button>}
            {!quiet && ready && seeking && !suits.length && <span className="room-seeking">{t('room.seeking')}</span>}
          </div>
        )}
        {shelf && !shelf.closing && (
          <Shelf list={shelf.list} kept={shelf.kept} tide={tide} name={t('room.ownKick')} onTry={tryKick} onKeep={keepKick} onClose={closeShelf}
            line={shelf.trying && heard.whole ? t('room.shelfHeard', { name: kickOnTrial.name || t('room.ownKick'), clear: heard.whole.clear, all: heard.whole.all }) : t('room.shelfText')} />
        )}
      </div>
      <header className="fp-drag" onDoubleClick={(e) => { e.stopPropagation(); if (!e.target.closest('.fp-nodrag')) frame?.onMaximize(); }}>
        <button type="button" className="room-icon fp-nodrag" aria-pressed={!p.bypass} title={t(p.bypass ? 'plate.on' : 'plate.bypass')} onClick={p.toggleBypass}><Power size={15} strokeWidth={2.2} /></button>
        <h2>{t('room.name')}</h2>
        {!small && status.candidates.length > 0 && (
          <button type="button" className="room-whom fp-nodrag" aria-haspopup="menu" aria-expanded={choosing} title={t('room.whom')} onClick={() => setChoosing(!choosing)}><span>{kicks || t('room.pick')}</span><ChevronDown size={14} /></button>
        )}
        <span className="room-space" />
        {!small && net && net.all > 0 && <span className="room-net" title={t('room.netHint')}>{t('room.net', { clear: net.clear, all: net.all })}</span>}
        {meets && !p.bypass && !shelf && <button type="button" className="room-before fp-nodrag" aria-pressed={before} title={t('room.beforeHint')} onClick={toggleBefore}>{t('room.before')}</button>}
        <button type="button" className="room-icon fp-nodrag" title={t(small ? 'room.large' : 'room.small')} onClick={() => resizeTo(!small)}><Minus size={16} /></button>
        {frame && <button type="button" className="room-icon fp-nodrag" title={t('plate.close')} onClick={frame.onClose}><X size={16} /></button>}
      </header>
      {choosing && <Kicks status={status} chosen={settings.kicks} onClose={() => setChoosing(false)} onChoose={(ids) => { const next = same([...ids].sort(), [...settings.found].sort()) ? [] : ids; if (!same(next, settings.kicks)) change('hand', { kicks: next }, { kicks: settings.kicks }); }} />}
      <span hidden data-bpm={bpm} data-type={definition.type} />
    </div>
  );
}
