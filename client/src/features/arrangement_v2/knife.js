/**
 * The split tool. A click cuts the clip under it; pressed and dragged up or down the knife cuts every row it
 * passes, straight down from where it was pressed, or slanted along the drag.
 *
 * knife: { from: { beat, y }, to: { beat, y }, slanted }, y in pixels from the first row.
 */
const rowsOf = ({ from, to }, height) => [Math.min(from.y, to.y), Math.max(from.y, to.y)].map((y) => Math.floor(y / height));

/** Where the knife passes the middle of a row */
function beatIn({ from, to, slanted }, row, height) {
  if (!slanted || from.y === to.y) return from.beat;
  const part = ((row + 0.5) * height - from.y) / (to.y - from.y);
  return from.beat + (to.beat - from.beat) * Math.min(1, Math.max(0, part));
}

/**
 * @param grid beats between two lines, 0 to cut anywhere
 * @returns {{ clip: object, row: number, beat: number }[]} from the top down
 */
export function knifeCuts(knife, { tracks, clips, height, grid = 0 }) {
  const [first, last] = rowsOf(knife, height);
  const cuts = [];
  for (let row = Math.max(0, first); row <= Math.min(last, tracks.length - 1); row++) {
    if (tracks[row].locked) continue;
    const at = beatIn(knife, row, height);
    const beat = grid ? Math.round(at / grid) * grid : at;
    for (const clip of clips) {
      if (clip.trackId !== tracks[row].id || clip.locked) continue;
      if (beat > clip.startTime && beat < clip.startTime + clip.duration) cuts.push({ clip, row, beat });
    }
  }
  return cuts;
}

/** Top and bottom of the rows that a straight knife goes through */
export function knifeSpan(knife, height) {
  const [first, last] = rowsOf(knife, height);
  return [Math.max(0, first) * height, (last + 1) * height];
}
