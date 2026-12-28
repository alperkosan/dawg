/**
 * The hand on the curve of an automation clip, inside its body; the name bar and the edges stay with the clip itself.
 *
 *   drag a point           moves it (Alt: off the grid, Shift: one direction only)
 *   drag the line          a new point, under the pointer
 *   double-click the body  a new point; on a point: gone; on a handle: straight again
 *   drag a handle          bends the way
 *   right-click            a point: gone; a handle or the line: hold until the next point, or not
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useArrangementStore } from '@/store/useArrangementStore';
import { isAutomation } from '@/lib/automation/songAutomation';
import { textAt } from '@/lib/automation/targets';
import { bendTo, curveHit, curveView, dragPoint, dropPoint, insertPoint, straighten, toggleHold } from '@/lib/automation/curveGestures';
import { CLIP_HEADER } from '../renderers/fades';
import { clipHeightIn, clipInset } from '../clipBox';

const DOUBLE = 320; // ms
const START = 3; // px before a press becomes a drag

export function useCurveEditing({ viewport, tracks, pixelsPerBeat, trackHeight, findClipAtPosition }) {
  const [hover, setHover] = useState(null); // { clipId, kind, index }
  const [draft, setDraft] = useState(null); // { clipId, points, at: { kind, index }, x, y, text }
  const drag = useRef(null);
  const lastPress = useRef({ time: 0, x: 0, y: 0 });

  // World coordinates, like the clips
  const bodyOf = useCallback((clip) => {
    const row = tracks.findIndex((track) => track.id === clip.trackId);
    return {
      x: clip.startTime * pixelsPerBeat, y: row * trackHeight + clipInset(trackHeight) + CLIP_HEADER,
      width: clip.duration * pixelsPerBeat, height: clipHeightIn(trackHeight) - CLIP_HEADER,
    };
  }, [tracks, pixelsPerBeat, trackHeight]);

  /** The curve under a place: { clip, area, view, hit }, or null outside the body of an automation clip. */
  const at = useCallback((x, y) => {
    // A point on the edge of a clip can be taken from just outside it
    const clip = [0, -8, 8].map((d) => findClipAtPosition(x + d, y)).find(isAutomation);
    if (!clip) return null;
    const area = bodyOf(clip);
    if (y < area.y || area.height < 22) return null;
    const view = curveView(area, pixelsPerBeat, clip.offset || 0);
    const hit = curveHit(clip.points, view, x, y, area);
    if (!hit && (x < area.x || x > area.x + area.width)) return null;
    const locked = clip.locked || tracks.find((track) => track.id === clip.trackId)?.locked;
    return { clip, area, view, hit, locked };
  }, [findClipAtPosition, bodyOf, pixelsPerBeat, tracks]);

  const commit = (clip, points) => {
    if (points !== clip.points) useArrangementStore.getState().updateArrangementClip(clip.id, { points });
  };

  const onGrid = (clip, time, free) => {
    const { snapEnabled, snapSize } = useArrangementStore.getState();
    if (!snapEnabled || free) return time;
    const shift = clip.startTime - (clip.offset || 0);
    return Math.round((time + shift) / snapSize) * snapSize - shift;
  };

  const show = (state, points, place, x, y) => {
    const { clip, view } = state;
    const value = place.kind === 'point' ? points[place.index].value : view.value(y);
    setDraft({ clipId: clip.id, points, at: place, x, y, text: textAt(clip.target, value) });
    state.points = points;
  };

  /** A press with the left button. @returns whether the curve took it */
  const press = useCallback((x, y, e, toWorld) => {
    const found = at(x, y);
    if (!found) return false;
    const now = performance.now();
    const before = lastPress.current;
    const double = now - before.time < DOUBLE && Math.hypot(x - before.x, y - before.y) < 8;
    lastPress.current = double ? { time: 0, x, y } : { time: now, x, y };
    const { clip, view, hit, locked } = found;
    if (locked || (!hit && !double)) return false;
    useArrangementStore.getState().setArrangementSelection([clip.id]);

    let { points } = clip;
    let place = hit;
    if (double) {
      if (hit?.kind === 'point') { commit(clip, dropPoint(points, hit.index)); setHover(null); return true; }
      if (hit?.kind === 'bend') { commit(clip, straighten(points, hit.index)); return true; }
      const made = insertPoint(points, { time: onGrid(clip, view.time(x), e.altKey), value: view.value(y) });
      points = made.points;
      place = { kind: 'point', index: made.index };
    }

    const state = { clip, view, points, moved: double };
    drag.current = state;
    if (double) show(state, points, place, x, y);
    const last = (clip.offset || 0) + clip.duration;
    let base = points;
    const grab = { x, y };

    const move = (event) => {
      const p = toWorld(event);
      if (!state.moved && Math.hypot(p.x - x, p.y - y) < START) return;
      if (!state.moved && place.kind === 'line') {
        const made = insertPoint(base, { time: onGrid(clip, view.time(x), event.altKey), value: view.value(y) });
        base = made.points;
        place = { kind: 'point', index: made.index };
      }
      state.moved = true;
      if (place.kind === 'bend') { show(state, bendTo(base, place.index, view.value(p.y)), place, p.x, p.y); return; }
      const from = base[place.index];
      let [dx, dy] = [p.x - grab.x, p.y - grab.y];
      if (event.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const time = dx === 0 ? from.time : onGrid(clip, view.time(view.x(from.time) + dx), event.altKey);
      show(state, dragPoint(base, place.index, { time, value: view.value(view.y(from.value) + dy) }, last), place, p.x, p.y);
    };
    const end = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      window.removeEventListener('keydown', key, true);
      drag.current = null;
      setDraft(null);
    };
    const up = () => {
      if (state.moved) commit(clip, state.points);
      end();
    };
    const key = (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      end();
    };
    state.end = end;
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    window.addEventListener('keydown', key, true);
    return true;
  }, [at]);

  useEffect(() => () => drag.current?.end?.(), []);

  const point = useCallback((x, y) => {
    if (drag.current) return true;
    const found = x === null ? null : at(x, y);
    const next = found?.hit && !found.locked ? { clipId: found.clip.id, ...found.hit } : null;
    setHover((was) => (was?.clipId === next?.clipId && was?.kind === next?.kind && was?.index === next?.index ? was : next));
    return Boolean(next);
  }, [at]);

  /** A right-click. @returns whether it was for the curve; elsewhere the menu of the clip opens */
  const rightClick = useCallback((x, y) => {
    const found = at(x, y);
    if (!found?.hit || found.locked) return false;
    const { clip, view, hit } = found;
    const { points } = clip;
    if (hit.kind === 'point') commit(clip, dropPoint(points, hit.index));
    else {
      const index = hit.kind === 'bend' ? hit.index : points.findLastIndex((p) => p.time <= view.time(x));
      if (index >= 0 && index < points.length - 1) commit(clip, toggleHold(points, index));
    }
    setHover(null);
    return true;
  }, [at]);

  return {
    draft, hover, press, point, rightClick,
    /** What is drawn larger: the thing in the hand, else the thing under the pointer */
    activeIn: (clipId) => (draft?.clipId === clipId ? draft.at : hover?.clipId === clipId ? hover : null),
    badge: draft && { x: draft.x - viewport.scrollX, y: draft.y - viewport.scrollY, text: draft.text },
  };
}
