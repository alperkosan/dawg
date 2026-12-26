import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Power, X } from 'lucide-react';
import '@fontsource-variable/archivo/wdth.css';
import '../kit/kit.css';
import './bugu.css';
import { WindowFrameContext } from '@/components/layout/WindowFrameContext';
import { SHELVES, SOUNDS, addEdit, resolve, withMine } from '@/lib/audio/effects/bugu/sounds';
import { useLocale } from '@/store/useLocaleStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { usePlugin } from '../kit';
import { PresetMenu } from '../kit/Faceplate';
import { usePlateKeys } from '../kit/usePlateKeys';
import { Glass } from './Glass';
import { PARTS, wordOf } from './parts';
import { openAutomationMenu } from '@/components/automation/openMenu';
import { useHeard } from '@/lib/automation/heard';
import { targetOf } from '@/lib/automation/targets';
import { turnsWithSong } from '@/lib/audio/effects/bugu/turning';
import { U } from '../kit/units';

const ORDER = SOUNDS.map((s) => s.id);
const FULL = { width: 720, height: 440 };
const SMALL = { width: 330, height: 186 };
const KEY = 'dawg-bugu-small';
const remembered = () => { try { return window.localStorage.getItem(KEY) === '1'; } catch { return false; } };
const clamp = (v) => Math.min(1, Math.max(0, v));
const DRUMS = /kick|snare|drum|davul|hat|crash|ride|\btom|perc|clap|snap|rim|shaker|808|\bsub\b/i;

/** What one sentence has to say, or null. A reason why something is missing goes before an invitation. */
function noticeOf(status, names, heard, playing) {
  if (names.length && names.every((name) => DRUMS.test(name))) return 'bugu.forMelodies';
  if (['several', 'audio', 'bus', 'failed'].includes(status.breath)) return `bugu.no.${status.breath}`;
  if (!heard && !playing) return 'bugu.playIt';
  return null;
}

/** What the song may do with a dial: a right-click offers a clip, and while it is turned it shows where it stands. */
function useTurning(p, id, control, value) {
  const target = turnsWithSong(id) ? targetOf(p.place(`mine.${id}`), control) : null, heard = useHeard(target, value);
  return [heard, target ? (e) => openAutomationMenu(e, target, value) : undefined];
}

function Distance({ p, value: own, onChange }) {
  const { t } = useLocale(), line = useRef(null), held = useRef(false);
  const [value, onContextMenu] = useTurning(p, 'distance', { label: t('bugu.distance'), min: 0, max: 1, unit: U.pct }, own);
  const move = (e) => { const r = line.current.getBoundingClientRect(); onChange(clamp(1 - (e.clientY - r.top) / r.height)); };
  const word = value < 0.2 ? 'nearest' : value < 0.45 ? 'near' : value < 0.7 ? 'far' : 'farthest';
  return (
    <div
      className="bugu-distance fp-nodrag" role="slider" tabIndex={0} aria-label={t('bugu.distance')} aria-orientation="vertical" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)} aria-valuetext={t(`bugu.w.${word}`)}
      onContextMenu={onContextMenu}
      onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture?.(e.pointerId); held.current = true; move(e); }} onPointerMove={(e) => held.current && move(e)}
      onPointerUp={() => { held.current = false; }} onPointerCancel={() => { held.current = false; }}
    >
      <span>{t('bugu.far')}</span><i ref={line}><b style={{ top: `${(1 - value) * 100}%` }} /></i><span>{t('bugu.near')}</span>
    </div>
  );
}

function Turn({ p, sound, part, off, dial: [key, min, max, read, write, word] }) {
  const { t } = useLocale(), own = read(sound.recipe), name = t(`bugu.${part}.${key}`);
  const [value, onContextMenu] = useTurning(p, `${part}.${key}`, { label: name, min, max, unit: max > 1 ? U.num : U.pct }, own), text = wordOf(word, value, t);
  return (
    <label className="bugu-dial" onContextMenu={onContextMenu}>
      <span>{name}<output>{text}</output></span>
      <input type="range" min={min} max={max} step={(max - min) / 200} value={value} disabled={off} aria-label={`${t(`bugu.${part}`)}: ${name}`} aria-valuetext={text}
        onChange={(e) => p.set(addEdit(p.v, write(Number(e.target.value))))} onDoubleClick={() => { const first = read(resolve({ sound: sound.id, mine: { [sound.id]: { take: sound.take } } }).recipe); p.set(addEdit(p.v, write(first))); }} />
    </label>
  );
}

function Inside({ p, sound, onDraw }) {
  const { t } = useLocale(), [menu, setMenu] = useState(false), anchor = useRef(null);
  const switchPart = (part) => p.set(withMine(p.v, { off: { ...p.v.mine?.[sound.id]?.off, [part]: !(p.v.mine?.[sound.id]?.off?.[part]) } }));
  useEffect(() => { onDraw(); });
  return (
    <div className="bugu-inside fp-nodrag">
      <div className="bugu-parts">
        {PARTS.map(([part, dials]) => {
          const off = Boolean(p.v.mine?.[sound.id]?.off?.[part]);
          return (
            <section key={part} className={off ? 'is-off' : undefined}>
              <h3><button type="button" role="switch" aria-checked={!off} onClick={() => switchPart(part)}><i />{t(`bugu.${part}`)}</button></h3>
              {dials.map((dial) => <Turn key={dial[0]} {...{ p, sound, part, off, dial }} />)}
            </section>
          );
        })}
      </div>
      <div className="bugu-tools">
        <button type="button" onClick={p.undo} disabled={!p.canUndo}>{t('plate.undo')}</button>
        <button type="button" onClick={p.redo} disabled={!p.canRedo}>{t('plate.redo')}</button>
        <span role="radiogroup" aria-label={t('plate.compare')}>
          {['A', 'B'].map((slot) => <button key={slot} type="button" role="radio" aria-checked={p.slot === slot} onClick={() => p.compare(slot)}>{slot}</button>)}
        </span>
        <button type="button" ref={anchor} aria-expanded={menu} onClick={() => setMenu(!menu)}>{t('bugu.saved')}</button>
        <button type="button" onClick={() => p.set(withMine(p.v, { edits: null, off: null, distance: null }))}>{t('bugu.asItWas')}</button>
        {menu && anchor.current && <PresetMenu p={p} anchor={anchor.current} onClose={() => setMenu(false)} />}
      </div>
    </div>
  );
}

function AllWindows({ p, sound, onTry, onPick }) {
  const { t } = useLocale(), timer = useRef(0);
  const consider = (id) => { clearTimeout(timer.current); timer.current = setTimeout(() => onTry(id && id !== p.v.sound ? id : null), id ? 60 : 90); };
  useEffect(() => () => { clearTimeout(timer.current); onTry(null); }, [onTry]);
  return (
    <div className="bugu-all fp-nodrag" onPointerLeave={() => consider(null)}>
      {SHELVES.map((shelf) => (
        <section key={shelf}>
          <h3>{t(`bugu.shelf.${shelf}`)}<small>{t(`bugu.shelfDoes.${shelf}`)}</small></h3>
          {SOUNDS.filter((s) => s.shelf === shelf).map((s) => (
            <button key={s.id} type="button" className="bugu-small" data-id={s.id} data-far={resolve({ ...p.v, sound: s.id }).distance} title={t(`bugu.line.${s.id}`)}
              aria-pressed={s.id === resolve(p.v).id} data-heard={s.id === sound.id || undefined} style={{ '--photo': `url(/bugu/small/${s.id}.webp)` }}
              onPointerEnter={(e) => e.pointerType !== 'touch' && consider(s.id)} onFocus={(e) => e.target.matches(':focus-visible') && consider(s.id)} onClick={() => { clearTimeout(timer.current); onPick(s.id); }}>
              <span>{s.name}</span>
            </button>
          ))}
        </section>
      ))}
    </div>
  );
}

export default function BuguUI(props) {
  const { effect, effectNode, trackId } = props;
  // The measured level belongs to the settings, but nobody moved it: it is no step to undo
  const own = useMemo(() => { const { fit, ...settings } = effect.settings || {}; return { ...effect, settings }; }, [effect]); // eslint-disable-line no-unused-vars
  const p = usePlugin({ ...props, effect: own });
  const { t, locale } = useLocale();
  const frame = useContext(WindowFrameContext);
  const root = useRef(null), glass = useRef(null), latest = useRef(p);
  latest.current = p;
  const [page, setPage] = useState('front');
  const [trying, setTrying] = useState(null);
  const [shown, setShown] = useState(null);
  const [before, setBefore] = useState(false);
  const [part, setPart] = useState(null);
  const [heard, setHeard] = useState(false);
  const [status, setStatus] = useState({ breath: 'none' });
  const [small, setSmall] = useState(false);

  const chosen = resolve(p.v), sound = useMemo(() => resolve(trying ? { ...p.v, sound: trying } : p.v), [p.v, trying]);
  const named = SOUNDS.find((s) => s.id === (shown || sound.id));

  // The picture
  useEffect(() => {
    const g = glass.current = new Glass(root.current, {
      shown: setShown,
      part: (next) => setPart((old) => (JSON.stringify([old?.patternId, old?.page, old?.pages]) === JSON.stringify([next?.patternId, next?.page, next?.pages]) ? old : next)),
      distance: (value) => latest.current.set(withMine(latest.current.v, { distance: +value.toFixed(3) })),
      wipe: (patternId, bar, on) => {
        const { v } = latest.current, bars = new Set(v.wiped?.[patternId] || []);
        if (on) bars.add(bar); else bars.delete(bar);
        const wiped = { ...v.wiped, [patternId]: [...bars].sort((a, b) => a - b) };
        if (!bars.size) delete wiped[patternId];
        latest.current.v = { ...v, wiped }; // a fast finger is ahead of the next render
        latest.current.set('wiped', wiped);
      },
    });
    document.fonts?.load?.('660 60px "Archivo Variable"', 'Işğ').then(() => g.write(false)).catch(() => {});
    return () => { g.dispose(); glass.current = null; };
  }, []);
  useEffect(() => { glass.current.follow(effectNode); return effectNode?.watch?.(setStatus); }, [effectNode]);
  useEffect(() => { glass.current.set({ page, sound, trying, before, bypass: p.bypass, wiped: p.v.wiped || {} }); }, [page, sound, trying, before, p.bypass, p.v.wiped]);
  useEffect(() => { glass.current.write(true); }, [named, page, locale, small]);
  useEffect(() => { effectNode?.attempt?.(trying); }, [effectNode, trying]);
  const step = useCallback((dir) => {
    const at = ORDER.indexOf(resolve(latest.current.v).id), next = (at + dir + ORDER.length) % ORDER.length;
    latest.current.set('sound', ORDER[next]);
    glass.current?.ready([ORDER[(next + dir + ORDER.length) % ORDER.length]]);
  }, []);
  useEffect(() => { const at = ORDER.indexOf(chosen.id), timer = setTimeout(() => glass.current?.ready([ORDER[(at + 1) % 12], ORDER[(at + 11) % 12]]), 600); return () => clearTimeout(timer); }, [chosen.id]);

  // Before: held, never left on
  const listen = useCallback((on) => { setBefore(on); effectNode?.port?.postMessage({ type: 'before', on }); }, [effectNode]);
  useEffect(() => () => effectNode?.port?.postMessage({ type: 'before', on: false }), [effectNode]);

  // Song running?
  const [playing, setPlaying] = useState(false);
  useEffect(() => { const timer = setInterval(() => { const on = Boolean(glass.current?.clock); setPlaying(on); if (on) setHeard(true); }, 250); return () => clearInterval(timer); }, []);

  // Small and large
  const panelId = `effect-${effect.id}`;
  const resizeTo = useCallback((on) => {
    const { panels, updatePanelState } = usePanelsStore.getState(), panel = panels[panelId];
    setSmall(on);
    try { window.localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* it opens large next time */ }
    if (!panel) return;
    if (on) { setPage('front'); updatePanelState(panelId, { fullSize: panel.size && panel.size.width > 500 ? panel.size : null, size: SMALL }); } else updatePanelState(panelId, { size: panel.fullSize || FULL });
  }, [panelId]);
  useEffect(() => {
    const panel = usePanelsStore.getState().panels[panelId];
    if (panel && !panel.size && remembered()) resizeTo(true);
    const observer = new ResizeObserver(() => { if (root.current) setSmall(root.current.offsetWidth < 500); });
    observer.observe(root.current);
    return () => observer.disconnect();
  }, [panelId, resizeTo]);

  usePlateKeys(root, p, {
    onEscape: () => { if (document.querySelector('.fp-menu')) return false; if (page !== 'front') setPage('front'); else frame?.onClose(); return true; },
    onKey: (e) => {
      const { key, target } = e, sideways = { ArrowRight: 1, ArrowLeft: -1 }[key], up = { ArrowUp: 1, ArrowDown: -1 }[key];
      if (e.ctrlKey || e.metaKey || e.altKey || (!sideways && !up)) return false;
      e.preventDefault();
      if (page === 'all') {
        const all = [...root.current.querySelectorAll('.bugu-small')], at = Math.max(0, all.indexOf(document.activeElement));
        all[(at + (sideways ? sideways * 3 : -up) + all.length) % all.length].focus();
        return true;
      }
      if (sideways && !target.closest?.('.bugu-distance')) step(sideways);
      else p.set(withMine(p.v, { distance: +clamp(sound.distance + (sideways || up) * 0.05).toFixed(3) }));
      return true;
    },
  });

  const names = status.names || [], notice = noticeOf(status, names, heard, playing);
  const open = (next) => { setPage(page === next ? 'front' : next); };
  return (
    <div ref={root} className={`bugu${small ? ' is-small' : ''}`} data-page={page} data-bypass={p.bypass || undefined} tabIndex={-1} role="group" aria-label={`Buğu: ${named.name}`}
      style={{ '--photo': `url(/bugu/${shown || sound.id}.webp)`, '--far': sound.distance }}>
      <div className="bugu-surface fp-nodrag" onPointerDown={(e) => { root.current.focus({ preventScroll: true }); glass.current.down(e); }} onPointerMove={(e) => glass.current.move(e)} onPointerUp={(e) => glass.current.up(e)}
        onPointerCancel={(e) => glass.current.up(e)}
        onWheel={(e) => page === 'front' && p.set(withMine(p.v, { distance: +clamp(sound.distance - Math.sign(e.deltaY) * Math.min(0.09, Math.abs(e.deltaY) / 1400)).toFixed(3) }))} />
      <header className="fp-drag" onDoubleClick={(e) => !e.target.closest('.fp-nodrag') && frame?.onMaximize()}>
        <button type="button" className="bugu-icon fp-nodrag" aria-pressed={!p.bypass} title={t(p.bypass ? 'plate.on' : 'plate.bypass')} onClick={p.toggleBypass}><Power size={15} strokeWidth={2.2} /></button>
        <h2>Buğu</h2>
        <nav className="fp-nodrag">
          <button type="button" className="bugu-page" aria-expanded={page === 'all'} onClick={() => open('all')}>{t('bugu.all')}</button>
          <button type="button" className="bugu-page" aria-expanded={page === 'inside'} onClick={() => open('inside')}>{t('bugu.goIn')}</button>
          <button type="button" className="bugu-icon" title={t(small ? 'bugu.large' : 'bugu.small')} onClick={() => resizeTo(!small)}><Minus size={16} /></button>
          {frame && <button type="button" className="bugu-icon" title={t('plate.close')} onClick={frame.onClose}><X size={16} /></button>}
        </nav>
      </header>

      {page !== 'all' && (
        <div className="bugu-title">
          {page === 'front' && <p className="bugu-shelf">{t(`bugu.shelf.${named.shelf}`)}</p>}
          <h1 className="bugu-name" aria-live="polite">{named.name}</h1>
          {page === 'front' && <p className="bugu-line">{t(`bugu.line.${named.id}`)}</p>}
        </div>
      )}
      {page === 'front' && <Distance p={p} value={sound.distance} onChange={(v) => p.set(withMine(p.v, { distance: +v.toFixed(3) }))} />}
      {page === 'front' && notice && <p className="bugu-notice" role="status">{t(notice)}</p>}
      {page === 'front' && part?.pages > 1 && !playing && (
        <div className="bugu-pager fp-nodrag" role="group" aria-label={t('bugu.bars')}>
          {Array.from({ length: part.pages }, (_, i) => <button key={i} type="button" aria-pressed={part.page === i} aria-label={`${t('bugu.bars')} ${i * 8 + 1}-${i * 8 + 8}`} onClick={() => { glass.current.page = i; }} />)}
        </div>
      )}
      {page === 'inside' && <Inside p={p} sound={sound} onDraw={() => glass.current?.write(false)} />}
      {page === 'all' && <AllWindows p={p} sound={sound} onTry={setTrying} onPick={(id) => { setTrying(null); p.set('sound', id); setPage('front'); }} />}
      {page !== 'all' && (
        <div className="bugu-walk fp-nodrag">
          <div className="bugu-more">
            <button type="button" aria-pressed={before} title={t('bugu.beforeHint')} onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); listen(true); }} onPointerUp={() => listen(false)} onPointerCancel={() => listen(false)}
              onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); listen(true); } }} onKeyUp={() => before && listen(false)} onBlur={() => before && listen(false)}>{t('bugu.before')}</button>
            <button type="button" className="bugu-take" onClick={() => p.set(withMine(p.v, { take: (sound.take + 1) % 4 || null }))} aria-label={`${t('bugu.take')}: ${sound.take + 1} / 4`}>
              <span>{t('bugu.take')}</span><i aria-hidden="true">{[0, 1, 2, 3].map((k) => <b key={k} className={k === sound.take ? 'is-on' : undefined} />)}</i>
            </button>
          </div>
          <button type="button" className="bugu-back" aria-label={t('bugu.previous')} onClick={() => step(-1)}><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" /></svg></button>
          <button type="button" className="bugu-next" aria-label={t('bugu.next')} onClick={() => step(1)}><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7" /></svg></button>
        </div>
      )}
      <span className="bugu-hidden" data-track={trackId} />
    </div>
  );
}
