/**
 * SPATIAL MIXER 3D: mixing by eye.
 *
 * - Left/right is pan, near/far is volume, height is frequency
 * - Each channel is a body of light with the shape of its own spectrum (stage/SpectrumTaps)
 * - The selected channel carries its EQ as dots on a line and its reverb as a ring on the floor
 * - Channels that hide each other are joined by a red bridge; "make room" dips the one that can spare it
 *
 * The scene lives in stage/stageScene, every change to the mix in stage/stageActions.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eye, RotateCcw, Undo2 } from 'lucide-react';
import { CURSORS } from '@/lib/ui/cursorSystem';
import { useMixerStore } from '@/store/useMixerStore';
import { createStage, panToX, volumeToZ, xToPan, zToVolume } from '../stage/stageScene';
import { SpectrumTaps } from '../stage/SpectrumTaps';
import { findClashes, freqToT, tToFreq, whoYields, withDip } from '../stage/mixAnalysis';
import { bandsOf, capture, flatBands, restore, setBands, setSpace, spaceBus, spaceOf } from '../stage/stageActions';
import { useStageTexts } from '../stage/stageTexts';
import './SpatialMixer3D.css';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const formatPan = (pan = 0) => {
  const v = Math.round(pan * 100);
  return Math.abs(v) <= 2 ? 'C' : v < 0 ? `L${-v}` : `R${v}`;
};
const formatDb = (db = 0) => (db <= -59.5 ? '-∞ dB' : `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`);
const formatHz = (f) => (f >= 1000 ? `${(f / 1000).toFixed(f >= 10000 ? 0 : 1)} kHz` : `${Math.round(f)} Hz`);
const isPass = (band) => band.type.endsWith('pass') || band.type === 'notch';
const put = (el, at, shift = 'translate(-50%, -50%)') => {
  el.style.transform = `translate3d(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px, 0) ${shift}`;
  el.style.visibility = at.ahead ? 'visible' : 'hidden';
};
/** The nearest and loudest channels get their names first; a name that would cover another one waits. */
const placeLabels = (labels, els) => {
  const taken = [];
  [...labels].sort((a, b) => b.near - a.near || b.level - a.level).forEach((l) => {
    const el = els.get(l.id);
    if (!el) return;
    el.dataset.width ||= el.offsetWidth;
    const half = el.dataset.width / 2 + 3;
    const box = { l: l.x - half, r: l.x + half, t: l.y - 22, b: l.y + 2 };
    const free = l.near || !taken.some((o) => box.l < o.r && box.r > o.l && box.t < o.b && box.b > o.t);
    if (free) taken.push(box);
    put(el, { ...l, ahead: l.ahead && free }, 'translate(-50%, -100%)');
    el.style.opacity = l.near ? 1 : l.silent || !l.known ? 0.4 : 0.8;
  });
};
const byRef = (map, id) => (el) => { if (el) map.set(id, el); else map.delete(id); };

const SpatialMixer3D = ({ tracks = [], trackIndexMap, activeChannelId, onSelectChannel, isVisible = true }) => {
  const text = useStageTexts();
  const rootRef = useRef(null);
  const mountRef = useRef(null);
  const stageRef = useRef(null);
  const labelEls = useRef(new Map());
  const zoneEls = useRef(new Map());
  const pointEls = useRef(new Map());
  const ringEl = useRef(null);
  const selectionRef = useRef(null);
  const undoRef = useRef([]);
  const firstRef = useRef(null);
  const heldRef = useRef(null);

  const [viewName, setViewName] = useState('perspective');
  const [front, setFront] = useState(false);
  const [error, setError] = useState(null);
  const [hoveredId, setHoveredId] = useState(null);
  const [draggingId, setDraggingId] = useState(null);
  const [heard, setHeard] = useState(false);
  const [clashes, setClashes] = useState([]);
  const [undoCount, setUndoCount] = useState(0);
  const [comparing, setComparing] = useState(false);
  const [note, setNote] = useState(null);
  const [heldBand, setHeldBand] = useState(null);

  const change = useMixerStore((s) => s.handleMixerParamChange);
  const toggleMute = useMixerStore((s) => s.toggleMute);
  const toggleSolo = useMixerStore((s) => s.toggleSolo);
  const muted = useMixerStore((s) => s.mutedChannels);
  const soloed = useMixerStore((s) => s.soloedChannels);

  const active = tracks.find((t) => t.id === activeChannelId) || null;
  const bus = useMemo(() => spaceBus(), [tracks]); // eslint-disable-line react-hooks/exhaustive-deps
  const flat = useMemo(flatBands, []);
  const bands = (active && bandsOf(active)) || flat;
  // The reverb channel itself is not sent into its own reverb
  const space = useCallback((track) => (track.id === bus?.id ? null : spaceOf(track, bus)), [bus]);

  // The scene reads this object every frame, so React updates never restart it
  const live = useRef({ taps: null, clashes: [] }).current;
  Object.assign(live, { tracks, activeId: active?.id, hoveredId, draggingId, muted, soloed, bands, space, clashes, visible: isVisible });
  useEffect(() => { stageRef.current?.wake(); });

  // --- One gesture is one undo step, stored only if it changed something ---
  const remember = useCallback((before) => {
    if (JSON.stringify(before) === JSON.stringify(capture())) return;
    undoRef.current = [...undoRef.current.slice(-49), before];
    setUndoCount(undoRef.current.length);
  }, []);
  const undo = useCallback(() => {
    const before = undoRef.current.pop();
    if (before) restore(before);
    setUndoCount(undoRef.current.length);
  }, []);
  const once = (action) => { const before = capture(); action(); remember(before); };

  // --- Hold to hear the mix as it was; letting go always brings the current one back ---
  const compare = useCallback((on) => {
    if (on && !heldRef.current && firstRef.current) {
      heldRef.current = capture();
      restore(firstRef.current);
    } else if (!on && heldRef.current) {
      restore(heldRef.current);
      heldRef.current = null;
    }
    setComparing(Boolean(heldRef.current));
  }, []);
  // A channel added while the stage is open joins the first state as it arrived
  useEffect(() => {
    const now = capture();
    const known = new Map((firstRef.current || []).map((t) => [t.id, t]));
    firstRef.current = now.map((t) => known.get(t.id) || t);
  }, [tracks.length]);

  // --- Scene ---
  useEffect(() => {
    const taps = new SpectrumTaps();
    live.taps = taps;
    let lastSearch = 0;
    live.onMeasured = (now) => {
      if (now - lastSearch < 1000) return;
      lastSearch = now;
      setHeard(true);
      const { muted: off, soloed: solo } = live;
      const sounds = live.tracks
        .filter((t) => t.type !== 'bus' && taps.get(t.id) && !off.has(t.id) && (solo.size === 0 || solo.has(t.id)))
        .map((t) => ({ id: t.id, pan: t.pan || 0, mean: taps.get(t.id).mean }));
      const found = findClashes(sounds, taps.shared, { time: taps.time });
      setClashes((old) => (old.map((c) => c.key + c.band).join() === found.map((c) => c.key + c.band).join() ? old : found));
    };

    let stage;
    try {
      stage = createStage(mountRef.current, live, ({ labels, selection, zones, front: isFrontView }) => {
        placeLabels(labels, labelEls.current);
        zones.forEach((z) => { const el = zoneEls.current.get(z.f); if (el) put(el, { ...z, x: Math.max(z.x, el.offsetWidth + 6) }, 'translate(-100%, -50%)'); });
        selectionRef.current = selection;
        selection?.points.forEach((p) => { const el = pointEls.current.get(p.id); if (el) put(el, p); });
        if (selection?.ring && ringEl.current) put(ringEl.current, selection.ring);
        setFront(isFrontView);
      });
    } catch (err) {
      taps.dispose();
      setError(err?.message || 'WebGL');
      return undefined;
    }
    stageRef.current = stage;
    const canvas = stage.canvas;
    let drag = null;
    let last = null;

    const down = (e) => {
      if (e.button !== 0) return;
      canvas.setPointerCapture?.(e.pointerId);
      canvas.style.cursor = CURSORS.grabbing;
      const id = stage.pick(e);
      if (!id) { drag = { x: e.clientX, y: e.clientY }; return; }
      if (last?.id === id && e.timeStamp - last.time < 340) {
        const before = capture();
        change(id, 'pan', 0);
        change(id, 'volume', 0);
        remember(before);
        last = null;
        return;
      }
      last = { id, time: e.timeStamp };
      live.onSelect?.(id);
      const track = live.tracks.find((t) => t.id === id);
      // Hold the orb where it was grabbed: a click alone moves nothing
      drag = { id, before: capture(), at: stage.ground(e, id), px: panToX(track.pan), pz: volumeToZ(track.volume ?? 0), x: e.clientX, y: e.clientY };
    };
    const move = (e) => {
      if (drag?.id) {
        if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 3) return;
        if (!drag.moved) { drag.moved = true; setDraggingId(drag.id); }
        const at = stage.ground(e, drag.id);
        if (!at || !drag.at) return;
        // Step by step, so Shift can slow the hand down in the middle of a drag
        const pace = e.shiftKey ? 0.25 : 1;
        drag.px += (at.x - drag.at.x) * pace;
        drag.pz += (at.z - drag.at.z) * pace;
        drag.at = at;
        change(drag.id, 'pan', Math.round(xToPan(drag.px) * 100) / 100);
        // Seen from the front there is no depth to drag in
        if (!stage.front()) change(drag.id, 'volume', zToVolume(drag.pz));
      } else if (drag) {
        stage.orbit(e.clientX - drag.x, e.clientY - drag.y);
        drag = { x: e.clientX, y: e.clientY };
        setViewName(null);
      } else {
        const id = stage.pick(e);
        setHoveredId(id);
        canvas.style.cursor = id ? CURSORS.grab : CURSORS.default;
      }
    };
    const up = () => {
      if (drag?.moved) remember(drag.before);
      drag = null;
      setDraggingId(null);
      canvas.style.cursor = CURSORS.default;
    };
    let wheel = null;
    const turn = (e) => {
      e.preventDefault();
      const id = stage.pick(e);
      const track = id && live.tracks.find((t) => t.id === id);
      if (!track) { stage.zoom(e.deltaY); return; }
      wheel ||= { before: capture() };
      clearTimeout(wheel.timer);
      wheel.timer = setTimeout(() => { remember(wheel.before); wheel = null; }, 400);
      change(id, 'volume', Math.round(clamp((track.volume ?? 0) - Math.sign(e.deltaY) * (e.shiftKey ? 0.1 : 0.5), -60, 12) * 10) / 10);
    };
    const events = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: up, wheel: turn };
    Object.entries(events).forEach(([name, fn]) => canvas.addEventListener(name, fn, { passive: false }));
    return () => {
      clearTimeout(wheel?.timer);
      stage.dispose();
      taps.dispose();
      stageRef.current = null;
      if (heldRef.current) { restore(heldRef.current); heldRef.current = null; }
    };
  }, [live, change, remember]);
  live.onSelect = onSelectChannel;

  const look = (name) => { setViewName(name); stageRef.current?.lookFrom(name); };

  // --- EQ dots and space ring: HTML buttons, so they can be reached by keyboard too ---
  const hold = (e, onMove, onEnd) => {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    el.focus();
    el.setPointerCapture(e.pointerId);
    const start = { x: e.clientX, y: e.clientY, before: capture(), scale: selectionRef.current };
    const moved = (m) => start.scale && onMove(m.clientX - start.x, m.clientY - start.y, start.scale, m);
    const done = () => {
      ['pointermove', 'pointerup', 'pointercancel'].forEach((n, i) => el.removeEventListener(n, i ? done : moved));
      remember(start.before);
      onEnd?.();
    };
    el.addEventListener('pointermove', moved);
    el.addEventListener('pointerup', done);
    el.addEventListener('pointercancel', done);
  };
  const editBand = (id, part) => {
    const list = live.bands;
    setBands(live.activeId, list.map((b) => (b.id === id ? { ...b, active: true, ...part } : b)));
  };
  const grabBand = (e, band) => {
    setHeldBand(band.id);
    hold(e, (dx, dy, scale, m) => {
      const fine = m.shiftKey ? 0.25 : 1;
      editBand(band.id, {
        frequency: Math.round(clamp(tToFreq(freqToT(band.frequency) - (dy * fine) / scale.pixelsTall), 20, 18000)),
        ...(isPass(band) ? {} : { gain: Math.round(clamp((band.gain || 0) + (dx * fine) / scale.pixelsPerDb, -15, 15) * 10) / 10 }),
      });
    }, () => setHeldBand(null));
  };
  const keyBand = (e, band) => {
    const steps = { ArrowRight: [0.5, 0], ArrowLeft: [-0.5, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (!steps) return;
    e.preventDefault();
    e.stopPropagation();
    once(() => editBand(band.id, { frequency: Math.round(clamp(band.frequency * 2 ** (steps[1] / 12), 20, 18000)), ...(isPass(band) ? {} : { gain: clamp((band.gain || 0) + steps[0], -15, 15) }) }));
  };
  const resetBand = (band) => once(() => {
    if (band.id.startsWith('room-')) setBands(live.activeId, live.bands.filter((b) => b.id !== band.id));
    else editBand(band.id, flat.find((b) => b.id === band.id) || { gain: 0 });
  });

  const spaceLevel = active ? space(active) : null;
  const grabRing = (e) => {
    const from = spaceLevel || 0;
    const id = active.id;
    hold(e, (dx, dy, scale) => setSpace(id, from - dx / scale.pixelsPerSpace, text.space));
  };

  const makeRoom = (clash) => once(() => {
    const sound = (id) => ({ id, mean: live.taps.get(id).mean });
    const id = whoYields(clash, sound(clash.a), sound(clash.b));
    const track = tracks.find((t) => t.id === id);
    const next = withDip(bandsOf(track) || flatBands(), clash.freq);
    setBands(id, next);
    onSelectChannel?.(id);
    const dip = next.find((b) => b.type === 'peaking' && b.gain < 0 && Math.abs(Math.log2(b.frequency / clash.freq)) < 0.3);
    setNote(text.gaveRoom(track.name, formatHz(dip.frequency), dip.gain));
  });
  useEffect(() => {
    if (!note) return undefined;
    const timer = setTimeout(() => setNote(null), 5000);
    return () => clearTimeout(timer);
  }, [note]);

  // Ctrl+Z belongs to the stage while the pointer or the focus is in it
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'z' || !undoRef.current.length) return;
      if (!rootRef.current?.matches(':hover, :focus-within') || /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      undo();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [undo]);

  if (error) {
    return (
      <div className="spatial-mixer-3d spatial-mixer-3d--fallback">
        <p>{text.failed}</p>
        <span>{error}</span>
      </div>
    );
  }

  const shown = tracks.find((t) => t.id === (draggingId || hoveredId)) || active;
  const name = (id) => tracks.find((t) => t.id === id)?.name;

  return (
    <div className="spatial-mixer-3d" ref={rootRef}>
      <div ref={mountRef} className="spatial-mixer-3d__canvas-mount" />

      <div className="spatial-mixer-3d__labels" aria-hidden="true">
        {Object.entries(text.zones).map(([f, label]) => (
          <div key={f} ref={byRef(zoneEls.current, Number(f))} className={`spatial-mixer-3d__zone ${viewName === 'top' ? 'is-hidden' : ''}`}>
            {label} <span>{formatHz(Number(f))}</span>
          </div>
        ))}
        {tracks.map((track) => {
          const number = trackIndexMap?.get(track.id);
          return (
            <div key={track.id} ref={byRef(labelEls.current, track.id)} data-width="" className={`spatial-mixer-3d__label ${track.id === active?.id ? 'is-active' : ''}`}>
              <span className="spatial-mixer-3d__label-code">{track.type === 'bus' ? `B${number || ''}` : String(number || '').padStart(2, '0')}</span>
              <span className="spatial-mixer-3d__label-name">{track.name}</span>
            </div>
          );
        })}
      </div>

      {active && !draggingId && (
        <div className="spatial-mixer-3d__handles">
          {bands.filter((b) => b.active !== false).map((band) => (
            <button
              key={band.id}
              type="button"
              ref={byRef(pointEls.current, band.id)}
              className={`spatial-mixer-3d__point ${band.gain || (isPass(band) && band.frequency > 40) ? 'is-set' : ''} ${heldBand === band.id ? 'is-held' : ''}`}
              style={{ '--track': active.color, cursor: isPass(band) ? CURSORS.resizeNS : CURSORS.grab }}
              aria-label={`${text.band(formatHz(band.frequency))} ${isPass(band) ? '' : formatDb(band.gain)}`}
              onPointerDown={(e) => grabBand(e, band)}
              onDoubleClick={() => resetBand(band)}
              onKeyDown={(e) => keyBand(e, band)}
            >
              <span>{formatHz(band.frequency)}{!isPass(band) && ` · ${formatDb(band.gain)}`}</span>
            </button>
          ))}
          {spaceLevel !== null && (
            <button
              type="button"
              ref={ringEl}
              className="spatial-mixer-3d__ring"
              style={{ '--track': active.color, cursor: CURSORS.resizeEW }}
              onPointerDown={grabRing}
              onDoubleClick={() => once(() => setSpace(active.id, 0, text.space))}
              onKeyDown={(e) => {
                const step = { ArrowLeft: 0.05, ArrowUp: 0.05, ArrowRight: -0.05, ArrowDown: -0.05 }[e.key];
                if (!step) return;
                e.preventDefault();
                e.stopPropagation();
                once(() => setSpace(active.id, spaceLevel + step, text.space));
              }}
            >
              {text.space} {Math.round(spaceLevel * 100)}%
            </button>
          )}
        </div>
      )}

      <div className="spatial-mixer-3d__hud-top">
        <div className="spatial-mixer-3d__tools">
          <div className="spatial-mixer-3d__group" role="tablist" aria-label={text.viewLabel}>
            {Object.entries(text.views).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={viewName === id} className={`spatial-mixer-3d__btn ${viewName === id ? 'is-active' : ''}`} onClick={() => look(id)}>
                {label}
              </button>
            ))}
          </div>
          <div className="spatial-mixer-3d__group">
            <button type="button" className="spatial-mixer-3d__btn" disabled={!undoCount || comparing} onClick={undo} title={`${text.undo} (Ctrl+Z)`}>
              <Undo2 size={12} /> {text.undo}
            </button>
            <button
              type="button"
              className={`spatial-mixer-3d__btn ${comparing ? 'is-active' : ''}`}
              title={text.compareHint}
              onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); compare(true); }}
              onPointerUp={() => compare(false)}
              onPointerCancel={() => compare(false)}
              onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); compare(true); } }}
              onKeyUp={() => compare(false)}
              onBlur={() => compare(false)}
            >
              <Eye size={12} /> {text.compare}
            </button>
          </div>
        </div>

        {heard && (
          <div className="spatial-mixer-3d__clashes" aria-live="polite">
            <div className="spatial-mixer-3d__clashes-title">{clashes.length ? text.clashes : text.clean}</div>
            {clashes.map((clash) => (
              <div key={clash.key} className="spatial-mixer-3d__clash">
                <span className="spatial-mixer-3d__clash-names">{name(clash.a)} × {name(clash.b)}</span>
                <span className="spatial-mixer-3d__clash-freq">{formatHz(clash.freq)}</span>
                <button type="button" className="spatial-mixer-3d__room" disabled={comparing} onClick={() => makeRoom(clash)}>{text.makeRoom}</button>
              </div>
            ))}
            {note && <div className="spatial-mixer-3d__note">{note}</div>}
          </div>
        )}
      </div>

      <div className="spatial-mixer-3d__hud-bottom">
        {shown && (
          <div className="spatial-mixer-3d__inspector">
            <span className="spatial-mixer-3d__inspector-dot" style={{ backgroundColor: shown.color }} />
            <span className="spatial-mixer-3d__inspector-name">{shown.name}</span>
            <span className="spatial-mixer-3d__inspector-val">{formatPan(shown.pan)}</span>
            <span className="spatial-mixer-3d__inspector-val">{formatDb(shown.volume ?? 0)}</span>
            <div className="spatial-mixer-3d__inspector-actions">
              <button type="button" aria-pressed={muted.has(shown.id)} className={`spatial-mixer-3d__mini-btn ${muted.has(shown.id) ? 'is-mute' : ''}`} onClick={() => toggleMute(shown.id)} title={`${text.mute} (M)`}>M</button>
              <button type="button" aria-pressed={soloed.has(shown.id)} className={`spatial-mixer-3d__mini-btn ${soloed.has(shown.id) ? 'is-solo' : ''}`} onClick={() => toggleSolo(shown.id)} title={`${text.solo} (S)`}>S</button>
              <button type="button" className="spatial-mixer-3d__mini-btn" onClick={() => once(() => { change(shown.id, 'pan', 0); change(shown.id, 'volume', 0); })} title={text.reset} aria-label={text.reset}><RotateCcw size={10} /></button>
            </div>
          </div>
        )}
        <div className="spatial-mixer-3d__hint">{!heard ? text.play : front ? text.hintFront : text.hint}</div>
      </div>
    </div>
  );
};

export default SpatialMixer3D;
