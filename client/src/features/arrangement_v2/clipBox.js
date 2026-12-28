/** Where a clip stands in its row. Drawing and grabbing both ask here. */

/** The air above and below; a low row gives it to the clip */
export const clipInset = (trackHeight) => (trackHeight >= 48 ? 4 : Math.max(1, Math.round(trackHeight / 14)));

export const clipHeightIn = (trackHeight) => trackHeight - clipInset(trackHeight) * 2;

/** From this height on a clip has room for its fades and its gain */
export const HANDLES_FROM = 40;
