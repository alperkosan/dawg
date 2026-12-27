/**
 * Crate: a crate of records. Somebody picks what the sound was cut on, says how old it is, and takes away what is too much.
 *
 * Records are heard while the pointer rests on them, and only here: nothing of that is a setting. Every choice is one step
 * of the studio. The mixer store is the only source of truth; what the pieces mean is in lib/audio/effects/crate/discs.js.
 */
import React, { useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Minus, Power, X } from 'lucide-react';
import '@fontsource-variable/archivo/wdth.css';
import '../kit/kit.css';
import './crate.css';
import { openAutomationMenu } from '@/components/automation/openMenu';
import { WindowFrameContext } from '@/components/layout/WindowFrameContext';
import { useHeard } from '@/lib/automation/heard';
import { targetOf } from '@/lib/automation/targets';
import { DISCS, RAW_DEFAULTS, clamp, flip, heardOf, pick, toAge, toPart, toRaw, yearsOf } from '@/lib/audio/effects/crate/discs';
import { isDrums } from '@/lib/audio/effects/crate/start';
import { bringBack, canTakeBack, listen, memory, plays, put, settle, soundAt, step, takeBack } from '@/lib/audio/effects/crate/steps';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useLocale } from '@/store/useLocaleStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { usePlugin } from '../kit';
import { PresetMenu } from '../kit/Faceplate';
import { U } from '../kit/units';
import { usePlateKeys } from '../kit/usePlateKeys';
import { Audition } from './Audition';
import { COLOURS, GREY } from './Scene';
import { View } from './View';
import { sentence, wordsFor } from './words';

const FULL = { width: 720, height: 440 };
const SMALL = { width: 330, height: 200 };
const KEY = 'dawg-crate-small';
const remembered = () => { try { return window.localStorage.getItem(KEY) === '1'; } catch { return false; } };
const TILT = [-0.8, 0.5, -0.3, 0.9, -0.6, 0.4, -0.9, 0.7, -0.4, 0.6];
const PARTS = ['tone', 'drift', 'dust'];
const RPM = ['33', '45', '78'];
const seen = new Set(); // Crates whose window has opened before
const calmly = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
/** Where the middle of a round handle of `size` stands. */
const spot = (value, size) => `calc(${size / 2}px + (100% - ${size}px) * ${value})`;

export default function CrateUI(props) {
  const { effect, effectNode, trackId, definition } = props;
  // How loud the channel is belongs to it, not to a sound somebody saves. The node plays by itself what the project says
  const own = useMemo(() => { const { fit, spared, ...settings } = effect.settings || {}; return { ...effect, settings }; }, [effect]); // eslint-disable-line no-unused-vars
  const p = usePlugin({ ...props, effect: own, effectNode: undefined }), { t, locale } = useLocale(), frame = useContext(WindowFrameContext);
  const root = useRef(null), view = useRef(null), audition = useRef(null), at = useMemo(() => [trackId, effect.id], [trackId, effect.id]);
  const [trying, setTrying] = useState(null);
  const [plain, setPlain] = useState(false); // the clean sound is heard, in this window only
  const [details, setDetails] = useState(false);
  const [menu, setMenu] = useState(null);
  const [size, setSize] = useState('mid');
  const [calm, setCalm] = useState(calmly);
  const [sweep, setSweep] = useState(() => (seen.has(effect.id) || calmly() ? 1 : 0));
  const [, refresh] = useReducer((n) => n + 1, 0);
  const playing = usePlaybackStore((s) => s.isPlaying), patterns = useArrangementStore((s) => s.patterns);
  const tracks = useMixerStore((s) => s.mixerTracks);
  const settings = useMemo(() => effect.settings || {}, [effect.settings]);

  // ---- what is heard: the project, a record that is tried, and where the song has the controls
  const heardSound = soundAt(effect.id);
  const tried = useMemo(() => (trying && trying !== settings.disc ? { ...settings, ...pick(settings, trying, { fit: heardSound?.fit ?? settings.fit, drums: isDrums(trackId, useMixerStore.getState().mixerTracks) }) } : null), [trying, settings, heardSound, trackId]);
  const shown = tried || settings, still = useMemo(() => heardOf(shown), [shown]);
  const target = (key, label) => targetOf(p.place(`mine.${key}`), { label: t(label), min: 0, max: 1, unit: U.pct });
  const targets = { age: target('age', 'crate.age'), tone: target('tone', 'crate.tone'), drift: target('drift', 'crate.drift'), dust: target('dust', 'crate.dust') };
  const turned = { age: useHeard(targets.age, undefined), tone: useHeard(targets.tone, undefined), drift: useHeard(targets.drift, undefined), dust: useHeard(targets.dust, undefined) };
  const words = JSON.stringify(turned), opening = sweep < 1 && !tried;
  const now = useMemo(() => {
    const dials = Object.fromEntries(Object.entries(JSON.parse(words)).filter(([, v]) => typeof v === 'number'));
    if (opening) dials.age = still.age * (1 - (1 - sweep) ** 3);
    return Object.keys(dials).length ? heardOf(shown, dials) : still;
  }, [shown, still, words, opening, sweep]);
  const disc = now.start.disc, id = disc?.id || 'none', away = plain || p.bypass, [ground, light] = away ? GREY : COLOURS[id], small = size === 'small';
  const idle = useMemo(() => !playing && !plays(at), [playing, at, patterns, tracks]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- choices. A drag is one step, from where it began
  const grab = useRef(null), later = useRef(0);
  const fresh = useCallback(() => memory(at)?.settings || {}, [at]);
  const settleStep = useCallback(() => { clearTimeout(later.current); const { current: before } = grab; grab.current = null; if (before && step(at, before)) refresh(); }, [at]);
  const hold = useCallback((change) => { grab.current ||= memory(at); setPlain(false); setSweep(1); put(at, change(fresh())); }, [at, fresh]);
  const once = useCallback((change) => { settleStep(); hold(change); settleStep(); }, [hold, settleStep]);
  const soon = useCallback(() => { clearTimeout(later.current); later.current = setTimeout(settleStep, 600); }, [settleStep]); // presses of a key in a row
  useEffect(() => () => settleStep(), [settleStep]);
  const choose = useCallback((next) => {
    setTrying(null);
    setPlain(false);
    settleStep();
    const before = memory(at);
    if (!before || before.settings.disc === next) return;
    put(at, pick(before.settings, next, { fit: soundAt(effect.id)?.fit ?? before.settings.fit, drums: isDrums(trackId, useMixerStore.getState().mixerTracks) }), { clearPreset: true });
    step(at, before);
    settle(at).then(refresh);
  }, [at, effect.id, settleStep, trackId]);
  const menuP = { ...p, loadPreset: (preset) => {
    settleStep();
    const before = memory(at), { fit } = before.settings;
    put(at, { ...Object.fromEntries(Object.keys(before.settings).map((key) => [key, undefined])), ...RAW_DEFAULTS, ...preset.settings, ...(preset.settings.disc && { fit }) }, { presetId: preset.id, presetName: preset.name });
    if (preset.settings.disc) put(at, toAge(fresh(), preset.settings.age));
    step(at, before);
    if (preset.settings.disc) settle(at).then(refresh);
  } };

  // ---- only listened to
  useEffect(() => { effectNode?.attempt?.(tried); }, [effectNode, tried]);
  useEffect(() => { effectNode?.port?.postMessage({ type: 'before', on: plain }); }, [effectNode, plain]);
  useEffect(() => {
    const player = audition.current = new Audition(effectNode);
    return () => { player.stop(); effectNode?.attempt?.(null); effectNode?.port?.postMessage({ type: 'before', on: false }); };
  }, [effectNode]);
  const over = useRef(false), timer = useRef(0);
  useEffect(() => { audition.current?.stop(!playing); setTrying(null); }, [playing]); // the song begins or ends: back to what was chosen
  const quiet = useCallback(() => { over.current = false; audition.current?.stop(); }, []);
  const consider = useCallback((next, direct = false) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setTrying(next);
      if (!next) { quiet(); return; }
      setPlain(false);
      over.current = true;
      if (usePlaybackStore.getState().isPlaying) return;
      const known = soundAt(effect.id);
      if (known) audition.current?.start(known);
      listen(at).then((sound) => { if (sound !== known) refresh(); if (over.current && !usePlaybackStore.getState().isPlaying) audition.current?.start(sound); });
    }, direct ? 0 : next ? 70 : 160);
  }, [at, effect.id, quiet]);
  useEffect(() => () => { clearTimeout(timer.current); over.current = false; }, []);

  // ---- the picture
  useEffect(() => {
    const picture = view.current = new View(root.current), motion = window.matchMedia?.('(prefers-reduced-motion: reduce)'), change = () => setCalm(calmly());
    motion?.addEventListener?.('change', change);
    seen.add(effect.id);
    const observer = new ResizeObserver(() => {
      const { offsetWidth: w, offsetHeight: h } = root.current || {};
      if (!w) return;
      setSize(w < 600 || h < 400 ? 'small' : w >= 960 && h >= 580 ? 'large' : 'mid');
      picture.wake();
    });
    observer.observe(root.current);
    return () => { motion?.removeEventListener?.('change', change); observer.disconnect(); picture.dispose(); view.current = null; };
  }, [effect.id]);
  useEffect(() => { view.current.follow(effectNode); }, [effectNode]);
  useEffect(() => { view.current.set({ id, age: now.age, own: { id: settings.disc, age: heardOf(settings).age }, raw: now.raw, parts: now.parts, untouched: now.own, hand: shown.hand || shown.fine && { tone: 1, drift: 1, dust: 1 }, off: shown.off, plain: away, small, calm }); }, [now, id, settings, shown, away, small, calm, details, size]);
  // Once the control walks to where the record stands: one sees that it takes the three parts along. Nothing of it is heard
  useEffect(() => {
    if (!opening) return undefined;
    let from = null, next = requestAnimationFrame(function walk(time) {
      from ??= time;
      setSweep(Math.min(1, (time - from) / 1100));
      if (time - from < 1100) next = requestAnimationFrame(walk);
    });
    return () => { cancelAnimationFrame(next); setSweep(1); };
  }, [opening]);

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
  const back = { undo: () => { settleStep(); setTrying(null); takeBack(effect.id); refresh(); }, redo: () => { settleStep(); bringBack(effect.id); refresh(); } };
  const onEscape = () => { if (menu) return false; if (trying) { consider(null, true); return true; } if (details) setDetails(false); else frame?.onClose(); return true; };
  usePlateKeys(root, back, { onEscape });
  // Of a slider the shortcuts of the studio hear nothing
  const inInput = (e) => {
    if (e.target.tagName !== 'INPUT') return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onEscape(); } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.stopPropagation(); back[e.shiftKey ? 'redo' : 'undo'](); }
  };
  const inCrate = (e) => {
    const n = DISCS.length, here = DISCS.findIndex((d) => d.id === (trying || settings.disc)), to = { ArrowRight: here + 1, ArrowDown: here + 1, ArrowLeft: here - 1, ArrowUp: here < 0 ? n - 1 : here - 1, Home: 0, End: n - 1 }[e.key];
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (to !== undefined) { e.preventDefault(); e.stopPropagation(); consider(DISCS[(to + n) % n].id, true); } else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); if (trying) choose(trying); }
  };
  /** Handlers of a slider: heard at once, one step when it is let go. */
  const slider = (change, first) => ({
    onChange: (e) => hold((s) => change(s, Number(e.target.value) / 100)), onPointerUp: settleStep, onBlur: settleStep, onKeyUp: soon, onPointerDown: () => { byKey.current = false; }, onKeyDown: () => { byKey.current = true; }, onDoubleClick: first,
  });
  const byKey = useRef(false), home = now.start.home;
  const snapped = (value) => (!byKey.current && Math.abs(value - home) < 0.011 ? home : value); // it settles where the record stands

  // ---- words
  const said = away ? t(p.bypass ? 'crate.off' : 'crate.plain') : sentence(wordsFor({ ...shown, ...(now !== still && !opening && { age: now.age }) }, opening ? still : now), t, locale), years = (age) => t('crate.years', { years: yearsOf(age) });
  const name = disc ? t(`crate.disc.${id}`) : t('crate.own'), spared = settings.off?.dust && settings.spared && tracks.find((track) => track.id === settings.spared), nameless = !settings.disc;
  const hint = tried ? t('crate.trying', { name }) : idle ? t('crate.silent') : small ? t('crate.hintSmall') : t(nameless ? 'crate.hintOwn' : 'crate.hint');
  const automation = (where, value) => (e) => openAutomationMenu(e, where, value);
  const dial = (key, label, title) => <RawDial key={key} {...{ p, label: t(label), name: key, title, value: now.raw[key], automation, slider }} />;

  return (
    <div ref={root} className="crate" data-size={size} data-away={away || undefined} data-type={definition.type} tabIndex={-1} role="group" aria-label={`Crate: ${name}`} style={{ '--ground': ground, '--light': light }} onKeyDown={inInput}>
      <header className="fp-drag" onDoubleClick={(e) => { if (!e.target.closest('.fp-nodrag')) frame?.onMaximize(); }}>
        <button type="button" className="crate-icon fp-nodrag" aria-pressed={!p.bypass} title={t(p.bypass ? 'plate.on' : 'plate.bypass')} onClick={p.toggleBypass}><Power size={15} strokeWidth={2.2} /></button>
        <h2>Crate</h2>
        <p className="crate-why">{t('crate.why')}</p>
        {canTakeBack(effect.id) && <button type="button" className="crate-undo fp-nodrag" title={t('crate.undoHint')} onClick={back.undo}>{t('plate.undo')}</button>}
        <div className="crate-hear fp-nodrag" role="radiogroup" aria-label={t('crate.hear')} onKeyDown={(e) => { if (e.key.startsWith('Arrow')) { e.preventDefault(); e.stopPropagation(); setPlain(!plain); } }}>
          {[true, false].map((on) => <button key={String(on)} type="button" role="radio" aria-checked={plain === on} tabIndex={plain === on ? 0 : -1} disabled={p.bypass} onClick={() => setPlain(on)}>{t(on ? 'crate.without' : 'crate.with')}</button>)}
        </div>
        <button type="button" className="crate-icon fp-nodrag" title={t(small ? 'crate.large' : 'crate.small')} onClick={() => resizeTo(!small)}><Minus size={16} /></button>
        {frame && <button type="button" className="crate-icon fp-nodrag" title={t('plate.close')} onClick={frame.onClose}><X size={16} /></button>}
      </header>

      <div className="crate-front">
        <canvas className="crate-stage" aria-hidden="true" />
        <div className="crate-set">
          <h1 aria-live="polite">{name}</h1>
          <p className="crate-does">{said}</p>
          <div className="crate-age" onContextMenu={automation(targets.age, now.age)}>
            <label htmlFor={`${panelId}-age`}>{t('crate.age')}</label><output htmlFor={`${panelId}-age`}>{years(now.age)}</output>
            <div className="crate-way">
              {Math.abs(now.age - home) >= 0.004 && !opening && <i style={{ left: spot(home, size === 'large' ? 30 : small ? 16 : 22) }} aria-hidden="true" />}
              <input id={`${panelId}-age`} type="range" className="fp-nodrag" min="0" max="100" step="1" value={Math.round(now.age * 100)} aria-valuetext={years(now.age)} style={{ '--to': spot(now.age, size === 'large' ? 30 : small ? 16 : 22) }}
                {...slider((s, value) => toAge(s, snapped(value)), () => once((s) => toAge(s, home)))} />
            </div>
            <div className="crate-ends"><span>{t('crate.new')}</span>
              {Math.abs(now.age - home) >= 0.004 && !opening && <button type="button" className="fp-nodrag" style={{ left: spot(home, size === 'large' ? 30 : 22) }} title={t('crate.backTo', { years: yearsOf(home) })} aria-label={t('crate.backTo', { years: yearsOf(home) })} onClick={() => once((s) => toAge(s, home))}>{yearsOf(home)}</button>}
              <span>{t('crate.old')}</span></div>
          </div>
          <div className="crate-parts">
            {PARTS.map((part) => {
              const on = !shown.off?.[part], percent = Math.round(now.parts[part] * 100);
              return (
                <div key={part} className="crate-part" data-part={part} onContextMenu={automation(targets[part], now.parts[part])}>
                  <button type="button" role="switch" className="fp-nodrag" aria-checked={on} onClick={() => once((s) => flip(s, part))}>{t(`crate.${part}`)}{(!on || part === 'dust') && <small>{t(on ? 'crate.dustIs' : 'crate.shut')}</small>}</button>
                  <div className="crate-line"><canvas aria-hidden="true" /><input type="range" className="fp-nodrag" min="0" max="100" step="1" value={percent} aria-label={t('crate.amountOf', { part: t(`crate.${part}`) })} aria-valuetext={on ? `%${percent}` : t('crate.shut')}
                    {...slider((s, value) => toPart(s, part, value), () => once((s) => toPart(s, part, heardOf({ ...s, hand: undefined }).parts[part])))} /></div>
                </div>
              );
            })}
          </div>
          {spared && !small && !tried && <p className="crate-note" role="status">{t('crate.spared', { name: spared.name })} <button type="button" className="fp-nodrag" onClick={() => once((s) => flip(s, 'dust'))}>{t('crate.open')}</button></p>}
          {!details && !small && <button type="button" className="crate-more fp-nodrag" aria-expanded={false} onClick={() => setDetails(true)}>{t('crate.details')}</button>}
        </div>
      </div>

      {details ? (
        <div className="crate-inside fp-nodrag">
          <div>
            {dial('wear', 'crate.tone', true)}{dial('wet', 'crate.all', true)}
            <div className="crate-tools">
              <button type="button" onClick={() => setDetails(false)}>{t('crate.backToDiscs')}</button>
              <button type="button" aria-expanded={Boolean(menu)} onClick={(e) => setMenu(menu ? null : e.currentTarget)}>{t('crate.saved')}</button>
            </div>
          </div>
          <div><h3>{t('crate.drift')}</h3>{dial('wow', 'crate.wow')}{dial('flutter', 'crate.flutter')}
            <div className="crate-dial" onContextMenu={automation(targetOf(p.place('rpm'), { label: t('crate.rpm'), options: RPM.map((label, value) => ({ label, value })) }), now.raw.rpm)}><span>{t('crate.rpm')}</span>
              <div className="crate-rpm" role="radiogroup" aria-label={t('crate.rpm')}>{RPM.map((label, i) => <button key={label} type="button" role="radio" aria-checked={Math.round(now.raw.rpm) === i} onClick={() => once((s) => toRaw(s, 'rpm', i))}>{label}</button>)}</div></div>
            <p>{t('crate.rpmDoes')}</p></div>
          <div><h3>{t('crate.dust')}</h3>{dial('crackle', 'crate.crackle')}{dial('hiss', 'crate.hiss')}{dial('follow', 'crate.follow')}</div>
          {menu && <PresetMenu p={menuP} anchor={menu} onClose={() => setMenu(null)} />}
        </div>
      ) : (
        <div className="crate-box fp-nodrag">
          <div className="crate-discs" role="listbox" tabIndex={0} aria-label={t('crate.discs')} aria-activedescendant={disc ? `${panelId}-${id}` : undefined} data-trying={tried ? '' : undefined} onKeyDown={inCrate} onPointerLeave={() => consider(null)} onBlur={() => trying && consider(null, true)}>
            {DISCS.map((d, i) => (
              <div key={d.id} id={`${panelId}-${d.id}`} role="option" className="crate-disc" data-disc={d.id} aria-selected={settings.disc === d.id} aria-label={`${t(`crate.disc.${d.id}`)}. ${t(`crate.does.${d.id}`)}`} data-tried={tried && trying === d.id ? '' : undefined} style={{ '--tilt': `${TILT[i]}deg` }}
                onPointerEnter={(e) => e.pointerType !== 'touch' && consider(d.id)} onClick={() => { clearTimeout(timer.current); choose(d.id); }}>
                <canvas aria-hidden="true" /><span>{t(`crate.disc.${d.id}`)}</span>
              </div>
            ))}
          </div>
          <p className="crate-hint" aria-live="polite">{hint}</p>
        </div>
      )}
    </div>
  );
}

function RawDial({ p, name, label, title, value: own, automation, slider }) {
  const target = targetOf(p.place(name), { label, min: 0, max: 1, unit: U.pct }), value = useHeard(target, own), percent = Math.round(clamp(value) * 100);
  return (
    <label className={`crate-dial${title ? ' is-title' : ''}`} onContextMenu={automation(target, value)}>
      <span>{label}</span><input type="range" min="0" max="100" step="1" value={percent} style={{ '--to': spot(percent / 100, 14) }} {...slider((s, next) => toRaw(s, name, next))} /><output>{U.pct.show(value)}</output>
    </label>
  );
}
