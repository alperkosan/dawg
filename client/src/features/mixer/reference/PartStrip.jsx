import React, { useMemo, useRef } from 'react';
import { PART } from './referenceStore';

const COLUMNS = 240;
const QUIET = -48;
const LOUD = -6;
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** How full a song is from start to end, with the compared part to drag. */
const PartStrip = ({ mix, from, onChange, label, hint }) => {
  const ref = useRef(null);
  const grabRef = useRef(0);
  const { duration } = mix;
  const length = Math.min(PART, duration);

  const shape = useMemo(() => {
    const columns = Math.min(COLUMNS, mix.loudness.length);
    let path = 'M0 100';
    for (let c = 0; c < columns; c++) {
      const a = Math.floor((c * mix.loudness.length) / columns);
      const b = Math.max(a + 1, Math.floor(((c + 1) * mix.loudness.length) / columns));
      let top = 0;
      for (let i = a; i < b; i++) top = Math.max(top, mix.loudness[i]);
      const share = Math.max(0.02, Math.min(1, (10 * Math.log10(top + 1e-9) - QUIET) / (LOUD - QUIET)));
      path += `L${(c / columns) * 1000} ${100 - share * 100}L${((c + 0.7) / columns) * 1000} ${100 - share * 100}`;
    }
    return `${path}L1000 100Z`;
  }, [mix]);

  const secondAt = (event) => {
    const box = ref.current.getBoundingClientRect();
    return ((event.clientX - box.left) / box.width) * duration;
  };
  const down = (event) => {
    if (event.button !== 0 || duration <= PART) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const at = secondAt(event);
    const inside = at >= from && at <= from + length;
    grabRef.current = inside ? at - from : length / 2;
    if (!inside) onChange(at - length / 2);
  };
  const move = (event) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) onChange(secondAt(event) - grabRef.current);
  };
  const key = (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    onChange(from + step);
  };

  return (
    <div
      ref={ref} className="mix-ref__strip" role="slider" tabIndex={0} title={duration > PART ? hint : undefined}
      aria-label={label} aria-valuemin={0} aria-valuemax={Math.max(0, Math.round(duration - length))} aria-valuenow={Math.round(from)}
      aria-valuetext={`${clock(from)} - ${clock(from + length)}`}
      onPointerDown={down} onPointerMove={move} onKeyDown={key}
    >
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true"><path d={shape} /></svg>
      <div className="mix-ref__part" style={{ left: `${(from / duration) * 100}%`, width: `${(length / duration) * 100}%` }}>
        <span>{clock(from)}</span>
      </div>
    </div>
  );
};

export default PartStrip;
