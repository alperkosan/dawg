import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Headphones, Minus, Power, SlidersHorizontal, Undo2, X } from 'lucide-react';
import '@fontsource-variable/archivo/wdth.css';
import '../kit/kit.css';
import './reverb.css';
import { WindowFrameContext } from '@/components/layout/WindowFrameContext';
import { useLocale } from '@/store/useLocaleStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { canTakeBack } from '@/lib/audio/effects/transient/steps';
import { key } from '@/lib/audio/effects/delay/notes';
import { PAGE, pageAt, selection } from '@/lib/audio/effects/delay/listen';
import { useScore, useStudy } from '@/lib/audio/effects/delay/study';
import { ENGINE, selectPlace, warning } from '@/lib/audio/effects/reverb/rules';
import { sampleRoom } from '@/lib/audio/effects/reverb/listen';
import { usePlugin } from '../kit';
import { clamp } from '../kit/units';
import { PresetMenu } from '../kit/Faceplate';
import { usePlateKeys } from '../kit/usePlateKeys';
import { usePage, useEdits, useAudition, toggleNotes } from '../delay/useInsert';
import { Controls } from './Controls';
import { useValues } from './useValues';
import { words } from './words';
import { Stage } from './Stage';
import { tails } from './strip';

function useWindow(root) {
  const [size, setSize] = useState(''), [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = root.current;
    let inView = false;
    const update = () => setVisible(inView && !document.hidden && !!el.clientWidth && !!el.clientHeight);
    const observer = new ResizeObserver(() => {
      const { clientWidth: w, clientHeight: h } = el;
      setSize(w < 680 || h < 405 ? 'mini' : w >= 1000 && h >= 560 ? 'large' : '');
      update();
    });
    const area = new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; update(); });
    area.observe(el);
    observer.observe(el);
    document.addEventListener('visibilitychange', update);
    return () => { area.disconnect(); observer.disconnect(); document.removeEventListener('visibilitychange', update); };
  }, [root]);
  return { size, visible };
}

function Main(props) {
  const { source, q, a, picked, mini, words, off, model, edits, name } = props;
  const { t, choose, places } = words;
  const { shortcut, kit } = source;
  const targets = new Set(shortcut?.notes.map(key)), canPick = q.notes.some((n) => n.selectable);
  const shared = [...new Set(model.notes.filter((n) => n.shared).map((n) => n.name))].join(', ');
  let hint = picked.size ? choose('Yalnız seçilenler odaya giriyor.', 'Only selected notes enter the room.') :
    choose('Bir vuruşa dokun, yalnız o yankılanır.', 'Tap a hit to echo just that hit.');
  if (picked.size && !model.notes.some((n) => n.chosen)) hint = t('other');
  if (shared) hint = mini ? choose(shared + ' da giriyor.', 'Also ' + shared) :
    choose('Aynı anda vuran ' + shared + ' da odaya giriyor.', shared + ' enters the room at the same time.');
  if (!a.wet || off) hint = off ? choose('Şu an yankı duyulmaz.', 'No reverb while listening dry.') : choose('Oda sesi kapalı.', 'Room level is off.');
  if (q.recording) hint = t(q.record ? 'recordInfo' : 'mixed');
  else if (q.empty) hint = choose('Nota eklediğinde burada seçebilirsin.', 'Add notes to select them here.');
  else if (!canPick) hint = t('noId');
  return <section className="ana">
    <div className="yer">
      <div className="yerler" role="group" aria-label={choose('Yer', 'Space')}>
        {places.map(({ id, name: label, tip }) => <button key={id} title={tip} data-place={id} aria-pressed={id === a.reverbAlgorithm}
          onClick={() => edits.once(selectPlace(id))}>{label}</button>)}
      </div>
      <span className="soz">{places.find((v) => v.id === a.reverbAlgorithm)?.tip}</span>
    </div>
    <Stage {...props} name={name} toggle={(keys) => edits.once(toggleNotes(source, picked, keys))} />
    <div className="sec">
      <span className="secim" title={hint}>{hint}</span>
      {canPick && targets.size > 0 && targets.size < source.counts.size &&
        <button className="kisa" title={t(kit ? 'snares' : 'endsTip')} aria-pressed={targets.size === picked.size && [...targets].every((k) => picked.has(k))}
          onClick={() => edits.once({ only: shortcut })}>{t(kit ? 'snares' : mini ? 'short' : 'ends')}</button>}
      {(canPick || picked.size > 0) && <button className="hepsi" aria-pressed={!picked.size} title={t('all')}
        onClick={() => edits.once({ only: null })}>{t(mini ? 'allShort' : 'all')}</button>}
    </div>
  </section>;
}

export default function ReverbUI(props) {
  const { effect, effectNode, trackId, definition } = props;
  const root = useRef(null), frame = useContext(WindowFrameContext);
  const { locale, t: tr } = useLocale(), text = words(locale, tr), { choose, t, number } = text;
  const { size, visible } = useWindow(root), mini = size === 'mini';
  const [more, details] = useState(false), [presets, setPresets] = useState(null);
  const at = useMemo(() => [trackId, effect.id], [trackId, effect.id]);
  // Opening this window must never send defaults to a running node or change a saved preset.
  const original = useMemo(() => ({ ...definition, defaultSettings: ENGINE }), [definition]);
  const p = usePlugin({ ...props, definition: original, effectNode: undefined });
  const own = useMemo(() => ({ ...ENGINE, ...Object.fromEntries(Object.entries(effect.settings || {}).map(([k, v]) => [k, v?.value ?? v])) }), [effect.settings]);
  const source = useScore(visible ? at : null), { playing, cursor, page: q, from, show } = usePage(source, visible);
  const edits = useEdits(at, ENGINE), position = pageAt(cursor) === from ? cursor : from;
  const { a, targets, menu } = useValues(p, own, visible ? source?.moves : null, playing || edits.grab.current ? null : position, text);
  const picked = useMemo(() => source && selection(source, own.engine && own.only), [source, own.engine, own.only]);
  const { measured, peaks } = useStudy(source, at, !more && a.engine ? q : null, p.bypass ? null : own, picked, sampleRoom, visible);
  const send = source?.send;
  const { plain, setPlain, alone, setAlone } = useAudition(effectNode, trackId, effect.id, send, p.bypass, measured);
  const off = plain || p.bypass, fix = !off && warning(measured);
  const rate = effectNode?.context?.sampleRate || 44100;
  const model = q && a.engine ? tails(q, picked, a, rate) : null;
  const blank = source && !source.score.length && !source.audio.length;
  const name = blank ? t('empty') : source?.song.tracks[trackId]?.name || q?.notes[0]?.name || t('record');
  const dist = text.distance(a.distance), subject = picked?.size ? choose('Seçilen sesler', 'Selection') : name;
  const where = text.places.find((v) => v.id === a.reverbAlgorithm);
  let result = t('legacy') + ' · ' + where?.name + ' · Mix ' + text.percent(a.wet);
  if (model) {
    const beats = text.beats(model.span);
    result = mini ? subject + ' · ' + dist + ' · ' + beats : subject + ' ' + where?.where + ', ' + dist + '. ' + choose('Kuyruk ', 'Tail ') + beats + '.';
    if (!a.direct) result = (send ? 'Send' : choose('Yalnız oda', 'Room only')) + ' · ' + dist + ' · ' + beats;
    if (!a.wet) result = a.direct ? choose('Oda sesi kapalı.', 'Room level is off.') : t('muted');
    if (send && a.direct) result = t('send');
    if (blank) result = t('noSound');
  }
  if (off) result = name + ' · ' + choose('Efektsiz dinleme', 'Listening without Reverb');

  const resize = () => {
    const { panels, updatePanelState } = usePanelsStore.getState(), id = 'effect-' + effect.id, panel = panels[id];
    if (panel) updatePanelState(id, mini ? { size: panel.fullSize || definition.initialSize } : { fullSize: panel.size, size: definition.minSize });
  };
  const back = (redo) => { edits.back(redo); details(false); };
  const escape = () => {
    if (presets) return false;
    if (more) { details(false); root.current.querySelector('.ayrinti')?.focus(); }
    else frame?.onClose();
    return true;
  };
  usePlateKeys(root, { undo: () => back(false), redo: () => back(true) }, {
    onEscape: escape,
    onKey(e) {
      const grip = e.target.dataset.grip;
      if (!grip || !/^(Home|End|Arrow(Up|Down|Right|Left))$/.test(e.key)) return false;
      e.preventDefault();
      const k = grip === 'decay' && /Up|Down/.test(e.key) ? 'wet' : grip;
      const delta = e.shiftKey ? 0.01 : k === 'decay' ? 0.1 : 0.05;
      const { min, max } = targets[k];
      const value = e.key === 'Home' ? min : e.key === 'End' ? max : a[k] + (/Up|Right/.test(e.key) ? delta : -delta);
      edits.once({ [k]: clamp(Math.round(100 * value) / 100, min, max) });
      return true;
    },
  });
  const inputKey = (e) => {
    if (!['INPUT', 'SELECT'].includes(e.target.tagName)) return;
    if (e.key === 'Escape') escape();
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') back(e.shiftKey);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const factory = p.presets.factory.map((x) => ({ ...x, category: t('old') }));
  const loadPreset = (preset) => { edits.begin(); p.loadPreset(preset); edits.settle(); details(false); };
  const title = effect.presetName || tr('plate.presets');
  const state = measured?.failed ? 'failed' : measured ? 'ready' : blank ? 'empty' : 'listening';
  return <div ref={root} className={'reverb ' + size} data-type="ModernReverb" data-state={state}
    role="group" aria-label="Reverb" tabIndex={-1} onKeyDown={inputKey}>
    <header className="fp-drag" onDoubleClick={(e) => { if (!e.target.closest('button')) frame?.onMaximize(); }}>
      <button className="power fp-nodrag" aria-pressed={!p.bypass} title={tr(p.bypass ? 'plate.on' : 'plate.bypass')} onClick={p.toggleBypass}><Power /></button>
      <h1>Reverb</h1>
      <strong className="sonuc" title={result} aria-live="polite">{result}</strong>
      <button className="geri fp-nodrag" title={t('undo')} disabled={!canTakeBack(effect.id)} onClick={() => back(false)}><Undo2 /><span>{t('undo')}</span></button>
      <button className="preset fp-nodrag" title={title} aria-label={tr('plate.presets')} onClick={(e) => setPresets(e.currentTarget)}><span>{title}</span><ChevronDown /></button>
      {!!a.engine && <button className="ayrinti fp-nodrag" aria-expanded={more} onClick={() => details(!more)}><SlidersHorizontal />{more && mini ? choose('Kapat', 'Close') : t(more ? 'close' : 'details')}</button>}
      <button className="resize fp-nodrag" title={tr(mini ? 'limiter.large' : 'limiter.small')} onClick={resize}><Minus /></button>
      {frame && <button className="close fp-nodrag" title={tr('plate.close')} onClick={frame.onClose}><X /></button>}
    </header>
    {q && (more || !a.engine ? <Controls {...{ a, own, edits, targets, menu, words: text, moves: source.moves }} /> :
      <Main {...{ source, a, q, model, name, blank, rate, picked, send, edits, off, peaks, playing, mini, large: size === 'large',
        visible, words: text, menu, moves: source.moves, port: effectNode?.port }} />)}
    <footer>
      <div className="ab" role="group" aria-label={t('listen')}>
        <button disabled={p.bypass} aria-pressed={off} onClick={() => setPlain(true)}>{t('before')}</button>
        <button disabled={p.bypass} aria-pressed={!off} onClick={() => setPlain(false)}>{choose('Efektli', 'With Reverb')}</button>
      </div>
      {trackId !== 'master' && <button className="tek" aria-pressed={alone} onClick={() => setAlone(!alone)}><Headphones />{t('solo')}</button>}
      {fix && <div className="uyari" role="status">
        {fix === 'peak' ? choose('Şarkı 0 dB’yi aşıyor', 'Mix exceeds 0 dB') : choose('Bas doluyor', 'Bass builds up')} (+{number(measured[fix], fix === 'peak' ? 2 : 1)} dB)
        {fix === 'bass' && !!a.engine && a.lowCut < 1000 && !source.moves.has('lowCut') &&
          <button className="duzelt" onClick={() => edits.once({ lowCut: Math.min(1000, Math.max(220, a.lowCut + 80)) })}>{choose('Low cut uygula', 'Apply Low cut')}</button>}
      </div>}
      {!!a.engine && !more && source && (source.last > 0 || from > 0) && <div className="pages">
        <button title={t('prev')} disabled={playing || from <= 0} onClick={() => show(from - PAGE)}><ChevronLeft /></button>
        {from / 4 + 1}–{from / 4 + 2}
        <button title={t('next')} disabled={playing || from >= source.last} onClick={() => show(from + PAGE)}><ChevronRight /></button>
      </div>}
    </footer>
    {presets && <PresetMenu p={{ ...p, presets: { ...p.presets, factory }, loadPreset }} anchor={presets} onClose={() => setPresets(null)} />}
  </div>;
}
