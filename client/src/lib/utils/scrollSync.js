/**
 * Keeps a fixed list and a grid on the same rows, and a ruler on the grid's columns.
 *
 * The grid and the list both scroll natively; whichever the user moves leads and the other one
 * follows. A follower's own scroll event reaches us a frame later, when the leader has already
 * moved on, so it must never be copied back: that would undo part of the user's scroll.
 *
 * @param {{ grid: HTMLElement, list: HTMLElement, ruler?: HTMLElement }} boxes
 * @returns {() => void} unlink
 */
export function linkScroll({ grid, list, ruler }) {
  // Each box's last known row, moved by the user or by us. Read back after a write: a box stops at its own end
  const known = new Map();

  const lead = (box, follower) => {
    if (known.get(box) === box.scrollTop) return; // our own write, or a sideways scroll
    known.set(box, box.scrollTop);
    follower.scrollTop = box.scrollTop;
    known.set(follower, follower.scrollTop);
  };

  const onGrid = () => {
    if (ruler) ruler.scrollLeft = grid.scrollLeft;
    lead(grid, list);
  };
  const onList = () => lead(list, grid);
  // The list has no columns of its own
  const onListWheel = (event) => {
    if (event.deltaX && !event.ctrlKey) grid.scrollLeft += event.deltaX;
  };

  // The grid's sideways scrollbar takes height the list does not lose; without this the list ends earlier
  const matchEnds = () => { list.style.paddingBottom = `${grid.offsetHeight - grid.clientHeight}px`; };
  const resize = new ResizeObserver(matchEnds);

  matchEnds();
  onGrid();
  resize.observe(grid);
  grid.addEventListener('scroll', onGrid, { passive: true });
  list.addEventListener('scroll', onList, { passive: true });
  list.addEventListener('wheel', onListWheel, { passive: true });

  return () => {
    resize.disconnect();
    grid.removeEventListener('scroll', onGrid);
    list.removeEventListener('scroll', onList);
    list.removeEventListener('wheel', onListWheel);
  };
}
