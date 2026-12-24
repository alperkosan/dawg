import React, { useEffect, useRef, useState } from 'react';

const BLACK = [1, 3, 6, 8, 10];
const isBlack = (note) => BLACK.includes(note % 12);

/** Piano keys to try the sound. Press lower on a key for a louder note; slide to play the next one. */
export function Keys({ from = 36, to = 84, onPlay, onStop, lit = [] }) {
  const [held, setHeld] = useState(null);
  const now = useRef(null);
  const whites = [];
  for (let n = from; n <= to; n++) if (!isBlack(n)) whites.push(n);
  const width = 100 / whites.length;

  const press = (note, velocity) => {
    if (now.current === note) return;
    if (now.current !== null) onStop(now.current);
    if (note !== null) onPlay(note, velocity);
    now.current = note;
    setHeld(note);
  };
  const latest = useRef(press);
  latest.current = press;
  useEffect(() => () => latest.current(null), []);

  const under = (e) => {
    const key = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.fp-key');
    if (!key || !e.currentTarget.contains(key)) return;
    const r = key.getBoundingClientRect();
    press(Number(key.dataset.note), Math.round(50 + 70 * Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))));
  };
  const Key = (note, style) => (
    <i key={note} className="fp-key" data-note={note} data-black={isBlack(note) || undefined} data-held={held === note || lit.includes(note) || undefined} style={style}>
      {note % 12 === 0 && <span>C{note / 12 - 1}</span>}
    </i>
  );

  return (
    <div className="fp-keys" aria-hidden="true"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        under(e);
      }}
      onPointerMove={(e) => now.current !== null && under(e)}
      onPointerUp={() => press(null)} onPointerCancel={() => press(null)}>
      {whites.map((n) => Key(n))}
      {whites.map((n, i) => n < to && isBlack(n + 1) && Key(n + 1, { left: `${(i + 1) * width}%`, width: `${width * 0.6}%` }))}
    </div>
  );
}
