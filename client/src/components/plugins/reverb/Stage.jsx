import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Move, MoveVertical } from 'lucide-react';
import { mixOf } from '@/lib/audio/effects/reverb/rules';
import { clamp } from '../kit/units';
import { beatNow } from '../limiter/Listening';
import { paint } from './scene';
import { decayFor, draw, strokes } from './strip';

function useLight(layer, port, enabled, reduced) {
  useEffect(() => {
    const el = layer.current;
    el.style.opacity = 0;
    if (!port || !enabled) return undefined;
    let last = 0;
    const listen = ({ data }) => {
      if (data.type !== 'roomLevel') return;
      const now = performance.now(), elapsed = now - last;
      if (reduced && elapsed < 200) return;
      last = now;
      const level = clamp((20 * Math.log10(data.rms) + 78) / 55, 0, 1);
      const fall = Math.exp(-elapsed / 50);
      el.style.opacity = reduced ? level * 0.34 : Math.max(level, level + (Number(el.style.opacity) - level) * fall);
    };
    port.addEventListener('message', listen);
    port.start();
    port.postMessage({ type: 'roomMeter', on: true });
    return () => {
      port.removeEventListener('message', listen);
      port.postMessage({ type: 'roomMeter', on: false });
    };
  }, [layer, port, enabled, reduced]);
}

export function Stage(props) {
  const { words, a, model, mini, large, name, q, playing, visible, off, send, port, rate, edits, menu, toggle, moves } = props;
  const { choose, t, tr, percent, number } = words;
  const scene = useRef(null), light = useRef(null), strip = useRef(null), buttons = useRef(null);
  const cursor = useRef(null), tip = useRef(null), grid = useRef(null), drag = useRef(null);
  const [reduced, reduce] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const pref = matchMedia('(prefers-reduced-motion: reduce)'), update = () => reduce(pref.matches);
    pref.addEventListener('change', update);
    return () => pref.removeEventListener('change', update);
  }, []);
  useLight(light, port, visible && !off && a.wet > 0, reduced);
  const { size, decay, reverbAlgorithm } = a;
  useLayoutEffect(() => {
    if (!visible) return undefined;
    const redraw = () => {
      const room = { size, decay, reverbAlgorithm };
      paint(scene.current, room, mini, false, rate);
      paint(light.current, room, mini, true, rate);
    };
    const resize = new ResizeObserver(redraw);
    resize.observe(scene.current);
    return () => resize.disconnect();
  }, [visible, size, decay, reverbAlgorithm, mini, rate]);

  const hits = strokes(model.notes);
  useLayoutEffect(() => {
    if (!visible) return undefined;
    const redraw = () => { grid.current = draw(strip.current, buttons.current, tip.current, { ...props, hits }); };
    redraw();
    const resize = new ResizeObserver(redraw);
    resize.observe(strip.current);
    return () => resize.disconnect();
  }, [props, hits, visible]);

  useEffect(() => {
    if (!playing || reduced || !visible) return undefined;
    const line = cursor.current;
    let frame;
    const move = () => {
      const beat = beatNow();
      line.hidden = !grid.current || beat == null || beat < q.from || beat >= q.from + q.beats;
      if (!line.hidden) line.style.left = grid.current.at(beat - q.from) + 'px';
      frame = requestAnimationFrame(move);
    };
    move();
    return () => { cancelAnimationFrame(frame); line.hidden = true; };
  }, [playing, q, reduced, visible]);

  const handle = (key) => ({
    'data-grip': key, role: 'slider', tabIndex: 0,
    onContextMenu: menu(key),
    onPointerDown(e) {
      if (e.button || drag.current || !grid.current) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      edits.begin();
      const step = (scene.current.clientHeight - (mini ? 20 : 0)) * (mini ? 0.19 : 0.22);
      drag.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, a, step, grid: grid.current };
    },
    onPointerMove(e) {
      const d = drag.current;
      if (!d || e.pointerId !== d.pointer) return;
      const dx = e.clientX - d.x, dy = d.y - e.clientY;
      if (!d.axis && Math.max(Math.abs(dx), Math.abs(dy)) < 3) return;
      d.axis ||= key === 'distance' ? key : Math.abs(dx) >= Math.abs(dy) ? 'decay' : 'wet';
      e.currentTarget.dataset.axis = d.axis;
      const v = d.axis === 'decay' ? decayFor(d.grid, dx) :
        Math.round(100 * clamp(d.a[d.axis] + dy / (d.axis === 'distance' ? d.step : mini ? 100 : 160), 0, 1)) / 100;
      if (v !== a[d.axis]) {
        e.currentTarget.classList.add('kullanildi');
        edits.change({ [d.axis]: v });
      }
    },
    onLostPointerCapture(e) {
      drag.current = null;
      delete e.currentTarget.dataset.axis;
      edits.settle();
    },
  });
  const d = a.distance, dist = words.distance(d), scale = (mini ? 0.73 : large ? 1.26 : 1) * (1 - 0.32 * d);
  const top = mini ? 'calc(' + (58 - 19 * d) + '% + ' + (8.4 + 3.8 * d) + 'px)' : 65 - 22 * d + '%';
  const height = Math.max(24, Math.round(40 * scale)), width = Math.round(Math.min(290, Math.max(132, 62 + name.length * 10)) * scale);
  const level = 20 * Math.log10(mixOf(a).dry);
  const position = dist + ' ' + percent(d) + (a.direct ? ' · ' + choose('Asıl ses ', 'Original ') + number(level, 2) + ' dB' : '');
  const original = off ? t('before') : !a.direct ? (send ? 'Send · ' : '') + choose('Yalnız oda', 'Room only') :
    level < -1 ? choose(mini ? 'Asıl ses' : 'Asıl ses de geri çekildi', 'Original') + ' (−' + number(-level) + ' dB)' : '';
  const time = words.beats(model.span) + ' · ' + words.time(model.time), wet = choose('oda ', 'room ') + percent(a.wet);
  return <>
    <div className="sahne">
      <canvas ref={scene} aria-hidden="true" /><canvas ref={light} className="dalga" aria-hidden="true" />
      <i className="golge" style={{ top: 'calc(' + top + ' + ' + (height / 2 + 6 * scale) + 'px)', width: width * (1.4 - 0.32 * d), height: 31 * scale }} />
      <div className="nesne" {...handle('distance')} aria-label={choose('Uzaklık', 'Distance')} aria-orientation="vertical"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(d * 100)} aria-valuetext={position}
        style={{ top, width, height, fontSize: Math.max(12, Math.round(17 * scale)), '--profil': Math.max(2, Math.round(4 * scale)) + 'px' }}
        title={name + ' · ' + position}>
        <svg viewBox="0 0 28 24"><path d="M2 11v2m4-6v10m4-14v18m4-13v8m4-11v14m4-10v6m4-4v2" /></svg>
        <b>{name}</b><span className="uzaklik">{dist}{moves.has('distance') && ' ↗ ' + percent(d)}</span>
      </div>
      <div className="yon"><MoveVertical />{choose('Öne çek · Arkaya it', 'Pull closer · Push back')}</div>
      {original && <span className="asil">{original}</span>}
    </div>
    <div className="kuyruk">
      <div className="olcu" title={choose('Kuyruk süresi nota bitince başlar. İkinci ölçüden sonrası sıkıştırılır.', 'The tail starts at note end. Time is compressed after two bars.')}>
        <b>{choose('Kuyruk', 'Tail')}</b><output className="sure" onContextMenu={menu('decay')}>{time}{moves.has('decay') && ' ↗'}</output>
        <output className="oda" onContextMenu={menu('wet')}>{wet}{moves.has('wet') && ' ↗'}</output>
        <small className="ipucu">{choose('↔ süre　↕ oda sesi', '↔ time　↕ room level')}</small>
      </div>
      <div className="serit">
        <canvas ref={strip} aria-hidden="true" />
        <div ref={buttons} className="notalar" role="group" aria-label={choose('Odaya giren notalar', 'Notes entering the room')}>
          {hits.map(({ id, note, keys }) => {
            const label = note.name + ' · ' + choose('Ölçü ', 'Bar ') + (Math.floor((note.beat + q.from) / 4) + 1) + ' · ' +
              choose('Vuruş ', 'Beat ') + number((note.beat + q.from) % 4 + 1) + (note.shared ? ' · ' + t('shared') : '');
            return <button key={id} data-shared={note.shared} disabled={!keys.length} title={label} aria-label={label} aria-pressed={note.chosen} onClick={() => toggle(keys)} />;
          })}
        </div>
        <i className="imlec" hidden ref={cursor} />
        <div ref={tip} className="uc" {...handle('decay')} aria-label={choose('Kuyruk süresi ve oda sesi', 'Tail time and room level')}
          aria-valuemin={0.1} aria-valuemax={20} aria-valuenow={a.decay} aria-valuetext={time + ', ' + wet} title={tr('reverb.wet') + ' ↕ · Decay ↔'}><Move /></div>
      </div>
    </div>
  </>;
}
