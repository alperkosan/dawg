import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { ViewBar } from '@/components/timeline/ViewBar';
import { useArrangementTexts } from '@/features/arrangement_v2/arrangementTexts';
import { STEP_WIDTH } from '@/lib/rendering/channelRackMetrics';
import { PATTERN_ROOM, roomFor } from '@/lib/ui/viewRange';

/** Where the rack is, and how much of it there is; follows its own scrolling */
function useScroll(gridRef, side, size, content) {
  const [state, setState] = useState({ at: 0, seen: 0, all: 0 });
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return undefined;
    const follow = () => setState((was) => {
      const next = { at: grid[side], seen: grid[size], all: grid[content] };
      return was.at === next.at && was.seen === next.seen && was.all === next.all ? was : next;
    });
    follow();
    const resize = new ResizeObserver(follow);
    resize.observe(grid);
    if (grid.firstElementChild) resize.observe(grid.firstElementChild);
    grid.addEventListener('scroll', follow, { passive: true });
    return () => {
      resize.disconnect();
      grid.removeEventListener('scroll', follow);
    };
  }, [gridRef, side, size, content]);
  return state;
}

/** The rows that do not fit; the list beside them goes along (linkScroll) */
export function RackRows({ gridRef }) {
  const { at, seen, all } = useScroll(gridRef, 'scrollTop', 'clientHeight', 'scrollHeight');
  if (all <= seen + 1) return null;
  return (
    <ViewBar
      orientation="vertical"
      className="channel-rack-layout__rows"
      range={{ from: at, to: at + seen }}
      total={all}
      onRange={({ from }) => { gridRef.current.scrollTop = from; return { from: gridRef.current.scrollTop, to: gridRef.current.scrollTop + seen }; }}
      zooms={false}
    />
  );
}

const BAR = 16 * STEP_WIDTH;
const toStep = (x) => Math.max(0, Math.round(x / STEP_WIDTH)) * STEP_WIDTH;

/**
 * An arrow at an end of the bar: a press goes on by a bar of music, holding it keeps going.
 * It also leads on where the bar ends: the steps go on for as long as one asks for them.
 */
function Arrow({ icon, title, onStep }) {
  const timer = useRef(0);
  const step = useRef(onStep);
  step.current = onStep;
  const stop = () => clearTimeout(timer.current);
  useEffect(() => stop, []);

  const start = (e) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const again = (wait) => {
      step.current();
      timer.current = setTimeout(() => again(80), wait);
    };
    stop();
    again(350);
  };

  return (
    <button type="button" title={title} aria-label={title} onPointerDown={start} onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onStep(); } }}>
      {React.createElement(icon, { size: 12 })}
    </button>
  );
}

/**
 * Sideways through the pattern. The steps are buttons, so they never stop halfway: the bar and its arrows go by
 * whole steps. Plain: a dozen channels in one thin line said nothing (the rack itself shows them).
 * @param {() => void} onMove told of every move by hand, before it is made
 */
export function RackSteps({ gridRef, patternLength, onMove }) {
  const t = useArrangementTexts();
  const { at, seen } = useScroll(gridRef, 'scrollLeft', 'clientWidth', 'scrollWidth');
  const go = (x) => {
    const grid = gridRef.current;
    onMove?.();
    grid.scrollLeft = toStep(x);
  };
  const wheel = useCallback((e) => {
    if (e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    gridRef.current.scrollLeft += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  }, [gridRef]);
  return (
    <div className="channel-rack-layout__steps">
      <Arrow icon={ChevronLeft} title={t.rackBack} onStep={() => go(gridRef.current.scrollLeft - BAR)} />
      <ViewBar
        className="channel-rack-layout__steps-bar"
        range={{ from: at, to: at + seen }}
        total={roomFor(patternLength, PATTERN_ROOM, 64) * STEP_WIDTH}
        onRange={({ from }) => go(from)}
        onWheel={wheel}
        zooms={false}
        title={t.rackBar}
      />
      <Arrow icon={ChevronRight} title={t.rackOn} onStep={() => go(gridRef.current.scrollLeft + BAR)} />
    </div>
  );
}
