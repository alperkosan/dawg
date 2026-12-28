import React, { useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Minus, Power, Undo2, X } from 'lucide-react';
import '@fontsource-variable/archivo/wdth.css';
import '../kit/kit.css';
import './delay.css';
import { WindowFrameContext } from '@/components/layout/WindowFrameContext';
import { useLocale } from '@/store/useLocaleStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { bringBack, canTakeBack, memory, put, step, takeBack } from '@/lib/audio/effects/transient/steps';
import { key, cleanOnly } from '@/lib/audio/effects/delay/notes';
import { ENGINE, divisions, mixOf, nudge, upgrade, warning, stepOf } from '@/lib/audio/effects/delay/rules';
import { PAGE, pageAt, pageOf, selection } from '@/lib/audio/effects/delay/listen';
import { useScore, useStudy } from '@/lib/audio/effects/delay/study';
import { usePlugin } from '../kit';
import { PresetMenu } from '../kit/Faceplate';
import { usePlateKeys } from '../kit/usePlateKeys';
import { Listening } from '../make-room/Listening';
import { Stage } from './Stage';
import { Controls } from './Controls';
import { useValues } from './useValues';
import { interval, model, nameOf, time, words } from './words';

const FULL = { width: 760, height: 450 }, SMALL = { width: 380, height: 320 };
const hover = (set, value) => ({
  onMouseEnter: () => set(value), onMouseLeave: () => set(null),
  onFocus: (e) => { if (e.currentTarget.matches(':focus-visible')) set(value); }, onBlur: () => set(null),
});

function usePage(source) {
  const playing = usePlaybackStore((s) => s.isPlaying);
  const cursor = usePlaybackStore((s) => s.isPlaying && !source?.song.map.moves ? pageAt(s.currentStep / 4) : s.currentStep / 4);
  const [manual, show] = useState(null);
  const line = source?.song.line;
  useEffect(() => { show(null); }, [cursor, playing, line]);
  const start = pageAt(cursor);
  const here = useMemo(() => source && pageOf(source, start), [source, start]);
  const from = playing ? start : manual ?? (here?.empty ? source.first : start);
  const page = useMemo(() => source && pageOf(source, from), [source, from]);
  return { playing, cursor, page, from, show };
}

export default function DelayUI(props) {
  const { effect, effectNode, trackId } = props;
  const p = usePlugin({ ...props, effectNode: undefined }), frame = useContext(WindowFrameContext);
  const { locale, t: tr } = useLocale(), t = (k, values) => tr('delay.' + k, values);
  const root = useRef(null), ears = useRef(null), grab = useRef(null);
  const at = useMemo(() => [trackId, effect.id], [trackId, effect.id]);
  const source = useScore(at), { playing, cursor, page: q, from, show } = usePage(source);
  const [plain, setPlain] = useState(false), [alone, setAlone] = useState(false), [size, setSize] = useState('');
  const [details, setDetails] = useState(false), [presets, setPresets] = useState(null);
  const [focus, setFocus] = useState(-1), [preview, setPreview] = useState(null), [hint, setHint] = useState(null);
  const [, refresh] = useReducer((v) => v + 1, 0);
  const own = useMemo(() => ({ ...ENGINE, ...Object.fromEntries(Object.entries(effect.settings || {}).map(([k, v]) => [k, v?.value ?? v])) }), [effect.settings]);
  const position = pageAt(cursor) === from ? cursor : from;
  const { a, menu } = useValues(p, own, source?.moves, playing || grab.current ? null : position, t);
  if (a.engine && a.delayModel === 2) a.delayModel = 3;
  a.bpm = source?.song.map.bpmAt(!playing && q?.notes[focus] ? from + q.notes[focus].beat : position) || own.bpm;
  const picked = useMemo(() => source && selection(source, a.engine && own.only), [source, own.only, a.engine]);
  const { measured, peaks } = useStudy(source, at, q, p.bypass ? null : own, picked);
  const off = p.bypass || plain, mini = size === 'mini';

  useEffect(() => {
    const observer = new ResizeObserver(() => {
      const { clientWidth: w, clientHeight: h } = root.current;
      setSize(w < 650 || h < 385 ? 'mini' : w >= 1000 && h >= 560 ? 'large' : '');
    });
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  const resize = () => {
    const { panels, updatePanelState } = usePanelsStore.getState(), id = 'effect-' + effect.id, panel = panels[id];
    if (panel) updatePanelState(id, mini ? { size: panel.fullSize || FULL } : { fullSize: panel.size || FULL, size: SMALL });
  };

  useEffect(() => {
    const clear = () => { setPlain(false); setAlone(false); };
    const listening = ears.current = new Listening(effectNode, trackId, effect.id, clear);
    return () => { listening.end(); clear(); };
  }, [effectNode, trackId, effect.id]);
  // On a parallel return the original already plays elsewhere. Without Delay the return should be silent.
  const gain = source?.send && !alone ? 0 : measured?.gain ?? 1;
  useEffect(() => { ears.current.before(plain && !p.bypass ? { gain, kicks: {} } : null); }, [plain, p.bypass, gain, effectNode]);
  useEffect(() => { ears.current.only(alone ? [trackId] : null); }, [alone, trackId, effectNode]);

  const settle = useCallback(() => {
    const before = grab.current;
    grab.current = null;
    if (before && step(at, before, ENGINE)) refresh();
  }, [at]);
  useEffect(() => settle, [settle]);
  const begin = () => { settle(); grab.current = memory(at); };
  const change = (values) => {
    grab.current ||= memory(at);
    put(at, values, { clearPreset: true });
  };
  const once = (values) => { begin(); change(values); settle(); };
  const back = (redo) => { settle(); (redo ? bringBack : takeBack)(effect.id); refresh(); };
  const escape = () => {
    if (presets) return false;
    if (details) { setDetails(false); root.current.querySelector('.details').focus(); }
    else frame?.onClose();
    return true;
  };
  usePlateKeys(root, { undo: () => back(false), redo: () => back(true) }, {
    onEscape: escape,
    onKey(e) {
      const grip = e.target.dataset.grip;
      if (!grip || !e.key.startsWith('Arrow')) return false;
      e.preventDefault();
      e.target.classList.add('used');
      once(nudge(a, grip === 'first', e.key));
      return true;
    },
  });
  const inputKey = (e) => {
    if (e.target.tagName !== 'INPUT') return;
    if (e.key === 'Escape') escape();
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') back(e.shiftKey);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const toggle = (note, i) => {
    const next = new Set(picked);
    if (next.has(note.key)) next.delete(note.key);
    else { next.add(note.key); setFocus(i); }
    const notes = [...next].map((k) => { const [patternId, instrumentId, noteId] = JSON.parse(k); return { patternId, instrumentId, noteId }; });
    once({ only: source.score.every((v) => next.has(v.key)) ? null : cleanOnly({ notes }) });
  };
  const factory = p.presets.factory.map((x) => ({
    ...x, settings: source?.send && x.settings.engine ? { ...x.settings, direct: 0, wet: 1 } : x.settings,
    name: x.settings.engine ? t(x.id) : x.name, category: t(x.settings.engine ? 'new' : 'old'),
  }));
  const title = factory.find((x) => x.id === effect.presetId)?.name || effect.presetName || tr('plate.presets');
  const loadPreset = (preset) => { begin(); p.loadPreset(preset); settle(); };
  const header = <header className="fp-drag" onDoubleClick={(e) => { if (!e.target.closest('button')) frame?.onMaximize(); }}>
    <button className="icon power fp-nodrag" aria-pressed={!p.bypass} title={tr(p.bypass ? 'plate.on' : 'plate.bypass')} onClick={p.toggleBypass}><Power /></button>
    <h1 title={t('why')}>Delay</h1><span className="about">{t('why')}</span>
    <button className="undo fp-nodrag" title={tr('transient.undoHint')} disabled={!canTakeBack(effect.id)} onClick={() => back(false)}><Undo2 /><span>{t('undo')}</span></button>
    <button className="preset fp-nodrag" title={title} onClick={(e) => setPresets(e.currentTarget)}><span>{title}</span><ChevronDown /></button>
    <button className="details fp-nodrag" aria-expanded={details} onClick={() => { setHint(null); setPreview(null); setDetails(!details); }}>{t(details ? 'close' : 'details')}</button>
    <button className="icon resize fp-nodrag" title={tr(mini ? 'limiter.large' : 'limiter.small')} onClick={resize}><Minus /></button>
    {frame && <button className="icon close fp-nodrag" title={tr('plate.close')} onClick={frame.onClose}><X /></button>}
  </header>;

  const main = () => {
    const { send, moves, shortcut, kit } = source;
    const ringing = measured?.from === from && measured.ringing;
    const { text, clue, extra } = words({ a, q, source, picked, off, bypass: p.bypass, ringing, t, locale });
    const direct = mixOf(a).dry > 0;
    const misplaced = !off && a.engine && !moves.has('direct') && (send ? direct : source.own && !direct);
    const fix = !misplaced && !off && !measured?.failed && warning(measured, a, send);
    const targets = new Set(shortcut?.notes.map(key)), canPick = Boolean(a.engine && q.notes.some((v) => v.selectable));
    const previewed = preview ? q.notes.flatMap((v, i) => targets.has(v.key) ? [i] : []) : [];
    const view = { q, blank: !source.score.length && !source.audio.length, off, mini, a: hint == null ? a : { ...a, noteDivision: hint }, focus, picked, extra, preview: previewed, peaks, t, locale };
    const info = fix ? ['lows', 'rise', 'beforePeak', 'peak'].map((k, i) => t(k) + ' ' + [measured.bass, measured.rise, measured.beforePeak, measured.peak][i].toFixed(1) + ' dB').join(' · ') : '';
    const label = interval(a, t), synced = a.tempoSync && a.engine;
    return <>
      <div className="summary">
        <strong className="result" title={text} aria-live="polite">{text}</strong>
        {!details && !q.empty && <div className={'legend' + (off || direct ? '' : ' hollow')}><i />{t(q.record ? 'record' : 'note')}{!off && <><i />{t('echo')}</>}</div>}
        {fix && <div className="warning" role="status" title={info}><span>{t(!fix[1] && moves.has('wet') ? 'automated' : fix[0])}</span>{fix[1] && <button className="fix" onClick={() => once(fix[2])}>{t(fix[1])}</button>}</div>}
        {(source.last > 0 || from > 0) && <div className="pages">
          <button title={t('prev')} disabled={playing || from <= 0} onClick={() => show(from - PAGE)}><ChevronLeft /></button>
          {from / 4 + 1}–{from / 4 + 2}
          <button title={t('next')} disabled={playing || from >= source.last} onClick={() => show(from + PAGE)}><ChevronRight /></button>
        </div>}
      </div>
      {details ? <Controls {...{ a, t, locale, moves, menu, begin, change, settle, once }} /> : <section className="main">
        <Stage {...{ view, playing, toggle, menu, begin, change, settle }} />
        <div className="choice">
          {hint != null && <span className="preview" role="tooltip">{hint !== a.noteDivision && t('preview') + ' · '}{!mini && nameOf(hint, t) + ' · '}{t('i' + hint)}</span>}
          <span className="clue" title={clue}>{clue}</span>
          {canPick && targets.size > 0 && targets.size < source.counts.size &&
            <button className="shortcut" {...hover(setPreview, true)} title={t(kit ? 'snares' : 'endsTip')} aria-pressed={targets.size === picked.size && [...targets].every((k) => picked.has(k))}
              onClick={() => { once({ only: shortcut }); setFocus(q.notes.findIndex((n) => targets.has(n.key))); }}>{t(kit ? 'snares' : mini ? 'short' : 'ends')}</button>}
          {a.engine > 0 && (canPick || picked.size > 0) && <button className="all" aria-pressed={!picked.size} title={t('all')} onClick={() => { setFocus(0); once({ only: null }); }}>{t(mini ? 'allShort' : 'all')}</button>}
        </div>
        <div className={'spacing' + (synced ? '' : ' old')} onContextMenu={a.tempoSync ? menu('noteDivision') : undefined}>
          <b>{t('space')}{moves.has('noteDivision') && ' ↗'}</b>
          {synced ? <div className="divisions" role="group" aria-label={t('space')}>
            {divisions.map((i) => <button key={i} data-div={i} {...hover(setHint, i)} aria-pressed={i === a.noteDivision}
              aria-label={[nameOf(i, t), t('i' + i), time(stepOf({ ...a, noteDivision: i }, a.bpm))].join(' · ')}
              onClick={() => once({ noteDivision: i })}>{nameOf(i, t)}</button>)}
          </div> : null}
          <span className="meaning">{synced ? t('i' + a.noteDivision) : label + ' · ' + (a.tempoSync ? time(stepOf(a, a.bpm)) : t('fixed'))}</span>
          {!synced && <button className="upgrade" onClick={() => once(a.engine ? { tempoSync: 1, noteDivision: upgrade(a).noteDivision } : upgrade(a))}>{t(a.tempoSync ? 'upgrade' : 'sync')}</button>}
        </div>
        <div className="character"><b>{t('character')}</b>
          {a.engine ? <><div className="models" role="group" aria-label={t('character')}>
            {[0, 1, 3, 4].map((m) => <button key={m} data-model={m} title={t('desc' + m)} aria-pressed={m === a.delayModel} onClick={() => once({ delayModel: m })}>{t('model' + m)}</button>)}
          </div><span className="says">{t('desc' + a.delayModel)}</span></> : <span>{model(a)} · {t('legacy')}</span>}
        </div>
      </section>}
      {!!misplaced && <div className="routing" role="status">
        {t(send ? 'send' : 'channel')}
        <button className="notice" onClick={() => once({ direct: send ? 0 : 1 })}>{t(send ? 'fixSend' : 'fixChannel')}</button>
      </div>}
      <footer><b>{t('listen')}</b><div className="ab">
        <button disabled={p.bypass} aria-pressed={off} onClick={() => setPlain(true)}>{t('before')}</button>
        <button disabled={p.bypass} aria-pressed={!off} onClick={() => setPlain(false)}>{t('with')}</button>
      </div>
      {trackId !== 'master' && <button className="solo" aria-pressed={alone} onClick={() => setAlone(!alone)}>{t('solo')}</button>}
      </footer>
    </>;
  };
  return <div ref={root} className={'delay ' + size} data-type="ModernDelay" data-state={measured?.failed ? 'failed' : measured ? 'ready' : q?.empty ? 'empty' : 'listening'}
    tabIndex={-1} role="group" aria-label="Delay" onKeyDown={inputKey}>
    {header}{q && main()}
    {presets && <PresetMenu p={{ ...p, presets: { ...p.presets, factory }, loadPreset }} anchor={presets} onClose={() => setPresets(null)} />}
  </div>;
}
