/** Where the arrangement stands on the screen, for whoever brings the clips to it. */
let ask = null;

export function announceTimeline(place) {
    ask = place;
    return () => { if (ask === place) ask = null; };
}

/** Only when it is really what one sees there, apart from `above`. */
export function timelinePlace(above) {
    const place = ask?.();
    if (!place?.canvas?.width || !place.rect.width || !place.rect.height) return null;
    const { left, top, width, height } = place.rect;
    const seen = document.elementsFromPoint(left + width / 2, top + height / 2).find((el) => !above.contains(el));
    return place.canvas.parentElement.contains(seen) ? place : null;
}
