import { useLayoutEffect } from 'react';

const GAP = 20;

/** Where a sticky rail stops: a rail longer than the view scrolls along until its end shows. */
export function railTop(viewHeight, railHeight) {
  return Math.min(GAP, viewHeight - railHeight - GAP);
}

/** Keeps that place right while the window or the rail changes size. */
export function useRailTop(railRef, viewSelector) {
  useLayoutEffect(() => {
    const rail = railRef.current;
    const view = rail?.closest(viewSelector);
    if (!view) return undefined;
    const place = () => { rail.style.top = `${railTop(view.clientHeight, rail.offsetHeight)}px`; };
    const observer = new ResizeObserver(place);
    observer.observe(view);
    observer.observe(rail);
    place();
    return () => observer.disconnect();
  }, [railRef, viewSelector]);
}
