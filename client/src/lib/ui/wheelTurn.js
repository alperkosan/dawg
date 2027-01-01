/** Which way the wheel turns: 1 down, -1 up, 0 for a swipe to the side. With Shift the browser reports the same wheel as sideways. */
export const wheelTurn = (e) => Math.sign(e.deltaY || (e.shiftKey ? e.deltaX : 0)) || 0;
