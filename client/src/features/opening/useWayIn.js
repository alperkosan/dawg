import { useEffect, useRef, useState } from 'react';
import { arrivedPart, openingSong } from './openingSong';
import { timelinePlace } from './timelinePlace';

/** A project that is there sooner than this shows no waiting at all */
const NAME_AFTER = 450;
/** ...and one that is nearly there does not begin with it either */
const WORTH_SHOWING = 600;
/** Nothing has come yet: say what is being waited for */
const SAY_AFTER = 2500;
const LONG_WAIT = 5; // seconds
/** The arrangement has to stand still before the clips set off for it; it is not waited for longer than this */
const PLACE_WITHIN = 900;

const timeLeft = (part, elapsed) => (part > 0 ? (elapsed / part) * (1 - part) : Infinity);

export const secondsLeft = (part, elapsed) => {
    const left = timeLeft(part, elapsed) / 1000;
    return left > 10 ? Math.ceil(left / 5) * 5 : Math.max(1, Math.ceil(left));
};

const NOTHING = { named: false, title: null, line: null };

/**
 * From the door to the studio.
 * `line` is what there is to say: null, { key } or { key, count }. `leaving` is null, 'fly' or 'fade'.
 */
export function useWayIn({ entered, opening, onOpen, sceneRef, rootRef }) {
    const [seen, setSeen] = useState(NOTHING);
    const [leaving, setLeaving] = useState(null);
    const namedRef = useRef(false);
    const onOpenRef = useRef(onOpen);
    onOpenRef.current = onOpen;

    useEffect(() => {
        if (!entered || !opening) return;
        const since = performance.now();
        let least = Infinity; // it only counts down
        const look = () => {
            const now = performance.now();
            const song = openingSong.get();
            const named = namedRef.current || (now - since > NAME_AFTER && Boolean(song?.title) && timeLeft(arrivedPart(song), now - song.since) > WORTH_SHOWING) || now - since > SAY_AFTER || navigator.onLine === false;
            let line = null;
            if (navigator.onLine === false) {
                line = { key: 'boot.offline' };
                least = Infinity;
            }
            else if (!song) line = now - since > SAY_AFTER ? { key: 'boot.arriving' } : null;
            else {
                const part = arrivedPart(song);
                const waited = now - song.since;
                if (part > 0.08 && part < 1 && waited > SAY_AFTER) {
                    const count = secondsLeft(part, waited);
                    if (count > LONG_WAIT || least < Infinity) least = Math.min(least, count);
                    if (least < Infinity) line = { key: 'boot.secondsLeft', count: least };
                }
            }
            namedRef.current = named;
            const title = song?.title || null;
            setSeen((old) => (old.named === named && old.title === title && old.line?.key === line?.key && old.line?.count === line?.count
                ? old : { named, title, line }));
        };
        look();
        const timer = setInterval(look, 100);
        return () => clearInterval(timer);
    }, [entered, opening]);

    useEffect(() => {
        if (!entered || opening) return;
        const scene = sceneRef.current;
        const since = performance.now();
        const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        const song = namedRef.current ? openingSong.get() : null;
        let frame = 0, timer = 0, last = '', same = 0;
        const go = (place) => {
            setLeaving(place ? 'fly' : 'fade');
            timer = setTimeout(() => {
                scene.land();
                openingSong.end();
                onOpenRef.current?.();
            }, scene.leave(place));
        };
        const wait = (now) => {
            const late = now - since > PLACE_WITHIN;
            const place = song?.arranged && !still ? timelinePlace(rootRef.current) : null;
            const at = place ? [place.rect.left, place.rect.top, place.rect.width, place.rect.height, place.beat, place.row, place.canvas.width].join() : '';
            same = at && at === last ? same + 1 : 0;
            last = at;
            const ready = !song || (scene.isFull() && (!song.arranged || still || same >= 3));
            if (ready || late) return go(place);
            frame = requestAnimationFrame(wait);
        };
        // The studio has drawn itself once before it is shown
        frame = requestAnimationFrame(() => { frame = requestAnimationFrame(wait); });
        return () => {
            cancelAnimationFrame(frame);
            clearTimeout(timer);
            scene.land();
            setLeaving(null);
        };
    }, [entered, opening, sceneRef, rootRef]);

    return { ...seen, leaving, namedRef };
}
