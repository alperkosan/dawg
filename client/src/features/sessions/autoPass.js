import { activeRequester, isSessionPilot } from './sessionRoles';

// A request is an intent, not permission to interrupt a gesture. Wait for
// pointer release and the last input handlers before freezing the editor.
export function watchTransfer(store, userId, roomId, transfer) {
  const pointers = new Set();
  const keys = new Set();
  let timer, passing = false, closed = false;
  function requested() {
    const { session, ready, blocked, busy, connected, saveState } = store.getState();
    return ready && connected && !blocked && !busy && saveState !== 'error'
      && session?.id === roomId && session.freeControl && isSessionPilot(session, userId)
      && activeRequester(session) && !pointers.size && !keys.size;
  }
  function check() {
    if (closed || passing || timer || !requested()) return;
    const { epoch, requestedBy } = store.getState().session;
    timer = setTimeout(async () => {
      timer = null;
      if (!requested()) return;
      const { session } = store.getState();
      if (session.epoch !== epoch || session.requestedBy !== requestedBy) return check();
      passing = true;
      try { await transfer(); } finally {
        passing = false;
        // Process a newer request that arrived while the previous pass was
        // blocked on the editor's save, but don't loop on a failed attempt.
        if (store.getState().session?.requestedBy !== requestedBy) check();
      }
    }, 24);
  }
  function input(event) {
    // A key or drag started in the editor may still end over chat. Always release it.
    if ((event.type === 'pointerdown' || event.type === 'keydown') && event.target?.closest?.('[data-session-chat]')) return;
    if (event.type === 'blur') { pointers.clear(); keys.clear(); }
    else if (event.type === 'pointerdown') pointers.add(event.pointerId);
    else if (event.type === 'keydown') keys.add(event.code || event.key);
    else if (event.type === 'keyup') keys.delete(event.code || event.key);
    else pointers.delete(event.pointerId);
    check();
  }
  const events = ['blur', 'pointerdown', 'pointerup', 'pointercancel', 'keydown', 'keyup'];
  events.forEach(type => window.addEventListener(type, input, true));
  const stop = store.subscribe(check);
  check();
  return () => {
    closed = true;
    clearTimeout(timer);
    stop();
    events.forEach(type => window.removeEventListener(type, input, true));
  };
}
