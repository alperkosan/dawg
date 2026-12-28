import React, { useLayoutEffect, useRef } from 'react';
import { Move, MoveHorizontal } from 'lucide-react';
import { beatNow } from '../limiter/Listening';
import { beats, clamp, closest, countOf, repeats } from '@/lib/audio/effects/delay/rules';
import { draw } from './Picture';
import { interval } from './words';

export function Stage({ view, playing, toggle, menu, begin, change, settle }) {
  const { q, a, t, mini, picked, extra, preview } = view;
  const area = useRef(null), line = useRef(null), coords = useRef(null), drag = useRef(null);
  const count = countOf(a), lanes = new Set(q.notes.map((n) => n.lane)).size;
  useLayoutEffect(() => {
    const paint = () => { coords.current = draw(area.current, view); };
    paint();
    const observer = new ResizeObserver(paint);
    observer.observe(area.current);
    return () => observer.disconnect();
  }, [view]);

  useLayoutEffect(() => {
    if (!playing) return undefined;
    let frame;
    const move = () => {
      const beat = beatNow(), pos = coords.current;
      line.current.hidden = !pos || beat === null || beat < q.from || beat >= q.from + q.beats;
      if (!line.current.hidden) line.current.style.transform = 'translateX(' + (pos.left + (beat - q.from) * pos.unit) + 'px)';
      frame = requestAnimationFrame(move);
    };
    move();
    return () => cancelAnimationFrame(frame);
  }, [playing, q]);

  const handle = (first) => {
    const down = (e) => {
      if (e.button || !coords.current) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      begin();
      drag.current = { x: e.clientX, y: e.clientY, start: a, unit: coords.current.unit };
    };
    const move = (e) => {
      const d = drag.current;
      if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const dx = e.clientX - d.x, dy = d.y - e.clientY, { start, unit } = d;
      if (!d.axis && Math.max(Math.abs(dx), Math.abs(dy)) < 4) return;
      d.axis ||= Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
      e.currentTarget.classList.add('used');
      if (!first) {
        const n = countOf(start), wish = Math.round(n + dx / Math.max(8, unit * beats(start)));
        change({ feedbackLeft: n === wish ? start.feedbackLeft : repeats(wish, start) });
      } else if (d.axis === 'y') change({ wet: clamp(start.wet + dy / (mini ? 100 : 160), 0, 1) });
      else if (start.tempoSync) change({ noteDivision: closest(beats(start) + dx / unit) });
      else change({ timeLeft: clamp(start.timeLeft + dx * 60 / start.bpm / unit, start.engine ? 0.02 : 0.001, 4) });
    };
    const name = first ? 'first' : 'last';
    return <React.Fragment>
      <button className={'grip ' + name} data-grip={name} title={t(name)} aria-label={t(name) + ' ' + (first ? interval(a, t) : count)}
        onPointerDown={down} onPointerMove={move} onLostPointerCapture={() => { drag.current = null; settle(); }}
        onContextMenu={menu(first ? 'wet' : 'feedbackLeft')}>{first ? <Move /> : <MoveHorizontal />}</button>
      {first ? <div className="hint firstHint">
        <b>{count ? t('after', { value: interval(a, t) }) : t('open')}</b>
        <span><strong>{t(a.engine ? 'volume' : 'mix', { v: Math.round(a.wet * 100) })}</strong><small>{t(!count ? 'lift' : mini ? 'axes' : 'pull')}</small></span>
      </div> : <div className="hint"><b>{count > 12 ? t('lastOne') : t('nth', { n: count })}</b><small>{t('more')}</small></div>}
    </React.Fragment>;
  };

  return <div className="scroll">
    <div className="stage" ref={area} style={{ minHeight: (mini ? 91 : 119) + (mini ? 15 : 19) * lanes + (a.pingPong ? 14 : 0) }}>
      <canvas className="canvas" aria-hidden="true" />
      <div className="notes" role="group" aria-label={t('notes')}>
        {q.notes.map((v, i) => {
          const name = v.name + ' · ' + t('note') + ' ' + (i + 1) + (extra.includes(i) ? ' · ' + t('shared') : '');
          return <button key={v.key + '/' + i} title={name} aria-label={name} disabled={!a.engine || !v.selectable}
            data-shared={extra.includes(i)} data-preview={preview.includes(i)} aria-pressed={!picked.size || picked.has(v.key)} onClick={() => toggle(v, i)} />;
        })}
      </div>
      {handle(true)}{handle(false)}
      <div ref={line} className="line" hidden={!playing} />
      {q.empty && <div className="empty"><b>{t(view.blank ? 'empty' : 'emptyPage')}</b>{t('wait')}</div>}
    </div>
  </div>;
}
