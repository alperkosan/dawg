/**
 * "What is that ringing, who makes it, and what does the song I like have there?" The sound of some bars as a picture of notes, to
 * point at: a place in it says which channel plays there, is heard alone, and is one click away from the channel's EQ.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Play, RefreshCw, SlidersHorizontal, Square, X } from 'lucide-react';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { STEPS, stepSeconds } from '@/lib/listening/grid';
import { hzOf, nameOf, spell } from '@/lib/listening/pitch';
import { paintMap, places } from '@/lib/listening/paint';
import { SILENT, levelAt } from '@/lib/listening/soundMap';
import { AudioContextService } from '@/lib/services/AudioContextService';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { createReferencePlayer } from '../reference/referencePlayer';
import { loadReference, useReferenceStore } from '../reference/referenceStore';
import { ask, barsOfSong, closeAnalysis, isOld, look, measure, moveReference, secondsIn, sides, useAnalysisStore } from './analysisStore';
import { eqHere } from './eqHere';
import { useAnalysisTexts } from './analysisTexts';
import './AnalysisView.css';

const LOW = 24, HIGH = 132, LENGTHS = [1, 2, 4, 8], SHOWN = 6;
const FILES = 'audio/*,.mp3,.wav,.flac,.m4a,.ogg,.aac';

function useOld(mine, bar, bars) {
  const [old, setOld] = useState(false);
  useEffect(() => {
    let timer = null;
    const check = () => { clearTimeout(timer); timer = setTimeout(() => setOld(isOld(mine, bar, bars)), 400); };
    setOld(isOld(mine, bar, bars));
    const stops = [useMixerStore, useInstrumentsStore, useArrangementStore].map((store) => store.subscribe(check));
    return () => { clearTimeout(timer); stops.forEach((stop) => stop()); };
  }, [mine, bar, bars]);
  return old;
}

/** The maps that are shown. They are made when they are first looked at, and kept until the song is measured again. */
function useMaps(mine, place, result, source, show) {
  const [maps, setMaps] = useState({});
  const kept = useRef(new Map());
  const songs = useMemo(() => sides({ mine, place, result }), [mine, place, result]);
  useEffect(() => { kept.current.clear(); }, [songs]);
  useEffect(() => {
    let gone = false;
    const get = async (name, channel) => {
      const song = songs[name], key = `${name}:${channel || ''}`;
      if (!song) return null;
      if (!kept.current.has(key)) kept.current.set(key, ask('map', { name, channel, grid: song.grid, bar: song.bar, bars: mine.bars }));
      return { ...song, map: await kept.current.get(key) };
    };
    (async () => {
      if (!mine) { setMaps({}); return; }
      const own = show === 'mine' && source !== 'mix' ? source : null;
      const [a, b] = await Promise.all([show === 'reference' ? null : get('mine', own), show === 'mine' ? null : get('reference')]);
      if (!gone) setMaps({ mine: a, reference: b });
    })().catch((error) => { if (!gone) console.error('The picture could not be made:', error); });
    return () => { gone = true; };
  }, [songs, mine, source, show]);
  return { maps, songs };
}

/** Plays a chosen place of one of the songs, over and over, without what is above and below it. */
function usePlace(songs, chosen, result) {
  const [now, setNow] = useState(null);
  const player = useRef(null);
  const stop = useCallback(() => { player.current?.stop(); setNow(null); }, []);
  useEffect(() => { stop(); }, [songs, chosen, stop]);
  useEffect(() => () => player.current?.stop(), []);
  useEffect(() => usePlaybackStore.subscribe((state) => { if (state.isPlaying) stop(); }), [stop]);
  const play = async (side) => {
    if (now === side) { stop(); return; }
    if (usePlaybackStore.getState().isPlaying) await usePlaybackStore.getState().togglePlayPause();
    const context = AudioContextService.getAudioContext(), song = songs[side];
    if (context.state !== 'running') await context.resume();
    player.current ||= createReferencePlayer(context, AudioEngineGlobal.get()?.mixerService?.listening?.input);
    const [from, to] = secondsIn(song, chosen.from, chosen.to), gain = result?.gain || 0; // both as loud as the quieter one
    player.current.play({ buffer: song.buffer, from: Math.max(0, from), to: Math.min(song.buffer.duration, to), level: side === 'mine' ? Math.min(0, gain) : Math.min(0, -gain), band: { from: hzOf(chosen.low), to: hzOf(chosen.high) } });
    setNow(side);
  };
  return { now, play };
}

const AnalysisView = () => {
  const text = useAnalysisTexts();
  const { bar, bars, source, show, mine, place, result, busy, error } = useAnalysisStore();
  const { reference, busy: reading, error: unreadable } = useReferenceStore();
  const tracks = useMixerStore((s) => s.mixerTracks);
  const nameOfTrack = useCallback((id) => tracks.find((t) => t.id === id)?.name || id, [tracks]);
  const [most, setMost] = useState(1);
  const [chosen, setChosen] = useState(null); // { from, to, low, high }: steps from the first bar shown, notes
  const [who, setWho] = useState(null);
  const [drawn, setDrawn] = useState(null);
  const frame = useRef(null), canvas = useRef(null), readout = useRef(null), input = useRef(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const old = useOld(mine, bar, bars);
  const { maps, songs } = useMaps(mine, place, result, source, show);
  const { now, play } = usePlace(songs, chosen, result);

  // What the user came for is the picture, so the bars at the playhead are measured without asking
  useEffect(() => {
    let gone = false;
    barsOfSong().then((count) => {
      if (gone) return;
      setMost(count);
      if (useAnalysisStore.getState().bar === null) {
        const { playbackMode, currentStep = 0 } = usePlaybackStore.getState();
        look({ bar: playbackMode === 'song' ? Math.min(count, Math.max(1, Math.floor(currentStep / STEPS) + 1)) : 1 });
      }
      measure();
    });
    return () => { gone = true; closeAnalysis(); };
  }, []);
  const known = useRef(reference);
  useEffect(() => { if (known.current !== reference) { known.current = reference; if (reference) look({ show: 'difference' }); measure(); } }, [reference]);
  useEffect(() => { setChosen(null); }, [mine]);

  useEffect(() => {
    const watch = new ResizeObserver(([{ contentRect: { width, height } }]) => setSize({ w: Math.floor(width), h: Math.floor(height) }));
    watch.observe(frame.current);
    return () => watch.disconnect();
  }, []);

  const view = useMemo(() => ({ ...size, bar: mine?.bar ?? 1, bars: mine?.bars ?? bars, low: LOW, high: HIGH }), [size, mine, bars]);
  useEffect(() => {
    const el = canvas.current, { w, h } = view;
    if (!el || w < 120 || h < 80) return;
    const dense = Math.min(2, window.devicePixelRatio || 1), ctx = el.getContext('2d');
    el.width = Math.round(w * dense); el.height = Math.round(h * dense); ctx.setTransform(dense, 0, 0, dense, 0, 0);
    const first = show === 'reference' ? maps.reference : maps.mine;
    if (first && (show !== 'difference' || maps.reference)) paintMap(ctx, view, first, show === 'difference' ? maps.reference : null, { pixels: 2, firstStep: 1 });
    else { ctx.fillStyle = '#171512'; ctx.fillRect(0, 0, w, h); }
  }, [view, maps, show]);

  const at = (event) => { const box = canvas.current.getBoundingClientRect(); return places(view).at(Math.min(view.w, Math.max(places(view).left, event.clientX - box.left)), Math.min(places(view).tall, Math.max(0, event.clientY - box.top))); };
  const stepAt = (p) => (p.bar - view.bar) * STEPS + p.step;
  const boxOf = (a, b) => ({ from: Math.min(a.step, b.step), to: Math.max(a.step, b.step), low: Math.min(a.note, b.note), high: Math.max(a.note, b.note) });

  const choose = useCallback((box) => {
    const { mine: of } = useAnalysisStore.getState();
    setChosen(box); setWho(null);
    if (!box || !of) return;
    const { mine: song } = sides(useAnalysisStore.getState()), [from, to] = secondsIn(song, box.from, box.to);
    ask('who', { from, to, low: hzOf(box.low), high: hzOf(box.high) }).then((list) => setWho({ box, list })).catch(() => {});
  }, []);

  const move = (event) => {
    const p = mine && at(event), out = readout.current;
    if (!p || !out) return;
    const levels = ['mine', 'reference'].filter((side) => maps[side]).map((side) => { const { grid, bar: first, map, gain } = maps[side], level = levelAt(map, grid.start + ((first - 1) * STEPS + stepAt(p)) * stepSeconds(grid), p.note); return `${show === 'difference' ? `${text.show[side]} ` : ''}${level <= SILENT ? '-' : `${Math.round(level + gain)} dB`}`; });
    out.textContent = `${p.bar}.${Math.floor(p.step) + 1}   ${text.hz(hzOf(p.note))}   ${spell(p.note, 15)}   ${levels.join('   ')}`;
    if (drawn) setDrawn({ ...drawn, end: { step: stepAt(p), note: p.note } });
  };
  const down = (event) => {
    if (event.button !== 0 || !mine) return;
    const p = at(event); if (!p) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const start = { step: stepAt(p), note: p.note }; setDrawn({ start, end: start });
  };
  const up = () => {
    if (!drawn) return;
    const box = boxOf(drawn.start, drawn.end); setDrawn(null);
    // A click is a place too: the step and the three semitones around it
    if (box.to - box.from < 0.25 && box.high - box.low < 1) { const step = Math.floor(box.from); choose({ from: step, to: step + 1, low: box.low - 1.5, high: box.low + 1.5 }); } else choose({ ...box, to: Math.max(box.to, box.from + 0.25), high: Math.max(box.high, box.low + 1) });
  };

  const noteRange = ({ low, high }) => ({ low: Math.max(LOW, 69 + 12 * Math.log2(low / 440)), high: Math.min(HIGH, 69 + 12 * Math.log2(high / 440)) });
  const chooseFinding = (f) => choose({ from: f.kind === 'always' ? 0 : f.steps[0], to: f.kind === 'always' ? STEPS : f.steps[0] + 1, ...noteRange(f) });
  const chooseNote = (n) => choose({ from: n.step, to: n.step + n.steps, low: n.note - 1, high: n.note + 1 });

  const rectangle = (box, name) => {
    if (!box) return null;
    const p = places(view), x = (step) => p.x(view.bar, step), top = p.y(box.high);
    return <div className={name} style={{ left: x(box.from), width: Math.max(2, x(box.to) - x(box.from)), top, height: Math.max(3, p.y(box.low) - top) }} />;
  };
  const take = (files) => { if (files?.[0]) loadReference(files[0]); };
  const progress = reading || busy, go = (to) => { look({ bar: Math.max(1, Math.min(Math.max(1, most - bars + 1), to)) }); measure(); };
  const late = result?.timing.filter((t) => Math.abs(t.late) >= 5) || [];
  const findings = result?.ranges.slice(0, SHOWN) || [];
  const notesOf = (sign) => result?.notes.filter((n) => n.amount * sign > 0 && n.over === null).slice(0, 5) || [];

  return (
    <section className="mix-ana" aria-label={text.tab} onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }} onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); e.stopPropagation(); take(e.dataTransfer.files); } }}>
      <input ref={input} type="file" accept={FILES} hidden onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
      <div className="mix-ana__bar">
        <div className="mix-ana__tabs" role="group" aria-label={text.source}>
          {['mine', 'reference', 'difference'].map((id) => (
            <button key={id} type="button" aria-pressed={show === id} className={show === id ? 'is-on' : ''} disabled={id !== 'mine' && !place?.bar} title={id !== 'mine' && !reference ? text.needReference : id === 'difference' ? text.showHint : undefined} onClick={() => look({ show: id })}>{text.show[id]}</button>
          ))}
        </div>
        {show === 'mine' && (
          <select aria-label={text.source} value={source} onChange={(e) => look({ source: e.target.value })}>
            <option value="mix">{text.mix}</option>
            {mine?.channels.map((id) => <option key={id} value={id}>{nameOfTrack(id)}</option>)}
          </select>
        )}
        <div className="mix-ana__where">
          <button type="button" aria-label={text.back} title={text.back} disabled={Boolean(busy) || (bar ?? 1) <= 1} onClick={() => go(bar - bars)}><ChevronLeft size={14} /></button>
          <label>{text.bar}<input key={bar} type="number" min={1} max={most} defaultValue={bar ?? 1} disabled={Boolean(busy)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); }} onBlur={(e) => { const v = Math.round(Number(e.target.value)); if (v >= 1 && v !== bar) go(v); }} /></label>
          <button type="button" aria-label={text.on} title={text.on} disabled={Boolean(busy) || (bar ?? 1) + bars > most} onClick={() => go(bar + bars)}><ChevronRight size={14} /></button>
          <select aria-label={text.bars} value={bars} disabled={Boolean(busy)} onChange={(e) => { look({ bars: Number(e.target.value) }); measure(); }}>{LENGTHS.map((n) => <option key={n} value={n}>{n} {text.bars}</option>)}</select>
        </div>
        {reference && place?.bar && (
          <div className="mix-ana__where">
            <button type="button" aria-label={text.earlier} title={text.earlier} disabled={Boolean(busy) || place.bar <= 1} onClick={() => moveReference(-1)}><ChevronLeft size={14} /></button>
            <span>{text.where(place.bar)}</span>
            <button type="button" aria-label={text.later} title={text.later} disabled={Boolean(busy)} onClick={() => moveReference(1)}><ChevronRight size={14} /></button>
          </div>
        )}
        <span className="mix-ana__space" />
        {!reference && <button type="button" className="mix-ana__button" disabled={Boolean(reading)} onClick={() => input.current.click()}>{text.addReference}</button>}
        <button type="button" className={`mix-ana__button ${old && mine ? 'is-wanted' : ''}`} disabled={Boolean(busy) || (mine && !old)} onClick={measure}><RefreshCw size={12} />{!mine || mine.bar !== bar || mine.bars !== bars ? text.measure : old ? `${text.outdated} · ${text.again}` : text.again}</button>
      </div>

      <div className="mix-ana__body">
        <div className="mix-ana__picture">
          <div className="mix-ana__readout" ref={readout}>{text.hint}</div>
          <div className="mix-ana__frame" ref={frame}>
            <canvas ref={canvas} role="img" aria-label={text.picture} style={{ width: size.w, height: size.h }} onPointerMove={move} onPointerDown={down} onPointerUp={up} onPointerCancel={() => setDrawn(null)} />
            {mine && rectangle(chosen, 'mix-ana__chosen')}
            {mine && drawn && rectangle(boxOf(drawn.start, drawn.end), 'mix-ana__chosen')}
            {progress && (
              <div className="mix-ana__busy" role="status">
                <span>{reading || busy.what === 'compare' ? text.comparing : text.rendering}</span>
                <i><b className={progress.share === null || progress.share === undefined ? 'is-unknown' : ''} style={progress.share ? { transform: `scaleX(${progress.share})` } : undefined} /></i>
              </div>
            )}
            {!progress && (error || unreadable) && <p className="mix-ana__error" role="alert">{text.failed}</p>}
          </div>
        </div>

        <aside className="mix-ana__side">
          {chosen && (
            <div className="mix-ana__part">
              <h4>{text.chosen}<button type="button" aria-label={text.clear} title={text.clear} onClick={() => choose(null)}><X size={12} /></button></h4>
              <p>{text.range(hzOf(chosen.low), hzOf(chosen.high))} <em>{nameOf(chosen.low)} - {nameOf(chosen.high)}</em></p>
              <div className="mix-ana__pair">
                {['mine', 'reference'].filter((side) => songs[side]).map((side) => (
                  <button key={side} type="button" className={`mix-ana__button ${now === side ? 'is-playing' : ''}`} aria-pressed={now === side} onClick={() => play(side)}>{now === side ? <Square size={9} fill="currentColor" /> : <Play size={10} fill="currentColor" />}{side === 'mine' ? text.hearMine : text.hearReference}</button>
                ))}
              </div>
              {who?.box === chosen && (
                <>
                  <h5>{text.whoHere}</h5>
                  {!who.list.length && <p>{text.nobody}</p>}
                  <ul>
                    {who.list.slice(0, 5).map(({ id, level }) => (
                      <li key={id}>
                        <span title={nameOfTrack(id)}>{nameOfTrack(id)}</span>
                        <i><b style={{ transform: `scaleX(${Math.max(0.03, 1 + (level - who.list[0].level) / 30)})` }} /></i>
                        <button type="button" className="mix-ana__button" title={text.eqHint(nameOfTrack(id))} aria-label={text.eqHint(nameOfTrack(id))} onClick={() => eqHere(id, [hzOf(chosen.low), hzOf(chosen.high)])}><SlidersHorizontal size={11} />EQ</button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
          {result && show !== 'mine' && (
            <div className="mix-ana__part">
              {!place.sure && !place.byHand && <p className="mix-ana__unsure">{text.unsure}</p>}
              <h4>{text.differs}<span>{text.distance(text.number(result.distance))}</span></h4>
              {!findings.length && <p>{text.same}</p>}
              <ol>
                {findings.map((f) => (
                  <li key={`${f.kind}${f.low}${f.steps}`}>
                    <button type="button" onClick={() => chooseFinding(f)}>
                      <strong className={f.amount > 0 ? 'is-more' : 'is-less'}>{text.db(f.amount)} {f.amount > 0 ? text.more : text.less}</strong>
                      <span>{text.range(f.low, f.high)}, {f.kind === 'always' ? text.always : text.steps(f.steps.map((s) => s + 1))}</span>
                      {f.by?.length > 0 && <em>{f.by.slice(0, 2).map((c) => nameOfTrack(c.id)).join(', ')}</em>}
                    </button>
                  </li>
                ))}
              </ol>
              {[[-1, text.missing], [1, text.extra]].map(([sign, title]) => notesOf(sign).length > 0 && (
                <React.Fragment key={title}>
                  <h5>{title}</h5>
                  <div className="mix-ana__notes">{notesOf(sign).map((n) => <button key={`${n.step}${n.note}`} type="button" onClick={() => chooseNote(n)}>{nameOf(n.note)} <em>{view.bar + Math.floor(n.step / STEPS)}.{(n.step % STEPS) + 1}</em></button>)}</div>
                </React.Fragment>
              ))}
              <h5>{text.late}</h5>
              <p>{late.length ? late.slice(0, 4).map((t) => text.lateBy(t.step + 1, Math.round(t.late))).join(', ') : text.onTime}</p>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
};

export default AnalysisView;
