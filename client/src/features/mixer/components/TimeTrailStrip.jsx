import React, { useEffect, useRef, useState } from 'react';
import { BANDS, freqToT, sizeOf } from '../stage/mixAnalysis';
import { COVERED, mainCover } from '../stage/TimeTrail';

const LEFT = 84;    // room for the names of the frequency zones
const RIGHT = 14;
const MARKS = 16;   // the row of hits on top
const RULER = 14;
const LOST = '#ff7a6e';
const ZONES = [60, 1000, 12000];
const SUM_UP_MS = 400;

/**
 * The last two bars under the stage, on the same frequency heights: the chosen sound in its own
 * colour, the one that covers it in grey. As on the stage, what is covered is hollow.
 */
const TimeTrailStrip = ({ live, tracks, activeId, covered, text }) => {
  const canvasRef = useRef(null);
  const penRef = useRef(null);
  const autoRef = useRef(null);
  const pointerRef = useRef(null);
  const [sum, setSum] = useState(null);   // { id, all, lost, percent, by, known }
  const [under, setUnder] = useState(null); // the hit under the pointer

  // Nothing chosen: the sound that suffers most, for as long as it stays on the list
  if (!covered.some((c) => c.a === autoRef.current)) autoRef.current = covered[0]?.a || autoRef.current;
  const id = activeId || autoRef.current;
  const track = tracks.find((t) => t.id === id);
  const name = (other) => tracks.find((t) => t.id === other)?.name;

  useEffect(() => {
    let drawn = '';
    let hits = [];
    let by = null;
    let summedAt = 0;
    const size = new Float32Array(BANDS);

    live.drawTrail = () => {
      const canvas = canvasRef.current;
      const trail = live.taps?.trail;
      if (!canvas || !trail || !canvas.clientWidth) return;
      const { clientWidth: w, clientHeight: h } = canvas;
      const top = live.taps.top;
      live.taps.follow();
      const wide = (w - LEFT - RIGHT) / trail.slots;
      if (trail.at !== null) penRef.current.style.transform = `translateX(${(LEFT + (trail.at % trail.slots) * wide).toFixed(1)}px)`;
      penRef.current.style.visibility = trail.at === null ? 'hidden' : 'visible';

      const now = performance.now();
      if (now - summedAt > SUM_UP_MS) {
        summedAt = now;
        hits = track ? trail.hits(track.id, top) : [];
        const whole = track && !hits.length ? trail.whole(track.id, top) : null;
        by = whole ? whole.by : mainCover(hits);
        const next = { id: track?.id, all: hits.length, lost: hits.filter((x) => x.lost >= COVERED).length, percent: Math.round((whole?.lost || 0) * 20) * 5, by, known: trail.sounds.has(track?.id) };
        setSum((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
        const x = pointerRef.current;
        const near = x === null ? null : hits.find((hit) => Math.abs(LEFT + (hit.slot + 1) * wide - x) < Math.max(10, wide * 1.2)) || null;
        setUnder((old) => (JSON.stringify(old) === JSON.stringify(near) ? old : near));
      }

      const key = [trail.version, summedAt, w, h, track?.color].join();
      if (key === drawn) return;
      drawn = key;
      const ratio = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
        canvas.width = Math.round(w * ratio);
        canvas.height = Math.round(h * ratio);
      }
      const g = canvas.getContext('2d');
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.clearRect(0, 0, w, h);
      const low = h - RULER;
      const row = (low - MARKS) / BANDS;
      const xOf = (slot) => LEFT + slot * wide;

      // Bars and beats
      g.font = '11px system-ui, sans-serif';
      g.textBaseline = 'middle';
      const perBeat = 8;
      for (let i = 0; i <= trail.slots; i += perBeat) {
        const isBar = i % trail.perBar === 0;
        g.fillStyle = `rgba(255, 255, 255, ${isBar ? 0.22 : 0.08})`;
        g.fillRect(Math.round(xOf(i)), MARKS, 1, low - MARKS);
        const bar = i < trail.slots && trail.barAt(i);
        if (!bar) continue;
        g.fillStyle = `rgba(255, 255, 255, ${isBar ? 0.75 : 0.4})`;
        g.textAlign = 'left';
        g.fillText(isBar ? String(bar) : `${bar}.${(i % trail.perBar) / perBeat + 1}`, xOf(i) + 3, low + RULER / 2);
      }
      g.textAlign = 'right';
      ZONES.forEach((f) => {
        const y = low - freqToT(f) * (low - MARKS);
        g.fillStyle = 'rgba(255, 255, 255, 0.07)';
        g.fillRect(LEFT, Math.round(y), w - LEFT - RIGHT, 1);
        g.fillStyle = 'rgba(255, 255, 255, 0.5)';
        g.fillText(text.zones[f], LEFT - 10, Math.max(MARKS + 2, y));
      });
      if (!track || !(top > 0)) return;

      const paint = (slots, cell) => slots?.forEach((s, i) => {
        if (!s) return;
        sizeOf(s.bands, top, size);
        for (let b = 0; b < BANDS; b++) if (size[b] > 0.12) cell(xOf(i), low - (b + 1) * row, Math.min(1, size[b]), s.covered[b]);
      });
      paint(by && trail.sounds.get(by), (x, y, much) => {
        g.fillStyle = `rgba(214, 208, 200, ${(0.42 * much ** 2).toFixed(3)})`;
        g.fillRect(x, y, wide + 0.3, row + 0.3);
      });
      g.fillStyle = track.color;
      paint(trail.sounds.get(track.id), (x, y, much, gone) => {
        g.globalAlpha = 0.15 + 0.85 * much ** 2;
        const full = row * (1 - 0.72 * gone);
        g.fillRect(x, y + (row - full) / 2, wide - 0.6, full + (gone < 0.2 ? 0.3 : 0));
      });
      g.globalAlpha = 1;

      // Every hit: a full dot is heard, an empty one is not
      hits.forEach((hit) => {
        g.beginPath();
        g.arc(xOf(hit.slot + 1), MARKS / 2, 4, 0, Math.PI * 2);
        g.lineWidth = 1.5;
        if (hit.lost >= COVERED) { g.strokeStyle = LOST; g.stroke(); } else { g.fillStyle = track.color; g.fill(); }
      });
    };
    live.drawTrail();
    return () => { live.drawTrail = null; };
  }, [live, track, text]);

  const place = (hit) => `${hit.bar}.${hit.beat}.${hit.part}`;
  const mine = sum && sum.id === id && sum.known ? sum : null;
  const percent = under ? Math.round(under.lost * 20) * 5 : 0;

  return (
    <div className="spatial-mixer-3d__trail">
      <div className="spatial-mixer-3d__trail-title">
        <span>{text.trail}</span>
        {!mine && <span>{text.trailEmpty}</span>}
        {mine && <b>{track.name}</b>}
        {mine && (under
          ? <span className={under.lost >= COVERED ? 'is-covered' : ''}>{text.trailHit(place(under), percent, name(under.by))}</span>
          : <span className={mine.lost ? 'is-covered' : ''}>{!mine.all ? text.trailNoHits(mine.percent, name(mine.by)) : mine.lost ? text.trailCovered(mine.lost, mine.all, name(mine.by)) : text.trailHeard(mine.all)}</span>)}
      </div>
      <div
        className="spatial-mixer-3d__trail-plot"
        onPointerMove={(e) => { pointerRef.current = e.clientX - e.currentTarget.getBoundingClientRect().left; }}
        onPointerLeave={() => { pointerRef.current = null; setUnder(null); }}
      >
        <canvas ref={canvasRef} />
        <div ref={penRef} className="spatial-mixer-3d__trail-pen" />
      </div>
    </div>
  );
};

export default TimeTrailStrip;
