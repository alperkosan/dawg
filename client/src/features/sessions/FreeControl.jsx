import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocale } from '@/store/useLocaleStore';
import { SHARED_PANELS } from './sharedView';
import { useSessions } from './useSessions';
import { activeRequester, canEditSession } from './sessionRoles';

const workspace = () => document.querySelector('[data-session-workspace] .workspace__main-content');
const modalOpen = () => !!document.querySelector('dialog[open], [aria-modal="true"]:not([hidden]), [role="alertdialog"]:not([hidden])');
const contains = (rect, x, y, edge = 0) => x >= rect.left + edge && x <= rect.left + rect.width - edge
  && y >= rect.top + edge && y <= rect.top + rect.height - edge;

// A participant can point at the shared surface, never at account UI, files or device controls.
function pointAt(x, y, target) {
  if (target?.closest?.('[data-session-chat]')) return null;
  const chat = document.querySelector('[data-session-chat]');
  if (chat && contains(chat.getBoundingClientRect(), x, y)) return null;
  const area = workspace();
  const rect = area?.getBoundingClientRect();
  if (!rect || !contains(rect, x, y, 8) || modalOpen()) return null;
  if (target instanceof Element && target !== document.body && target !== document.documentElement
      && !target.closest?.('.session-takeover') && !area.contains(target)) return null;
  // Mobile drawers and the recording panel can sit over the main area.
  for (const sibling of area.parentElement.children) {
    if (sibling !== area && contains(sibling.getBoundingClientRect(), x, y)) return null;
  }
  for (const panel of area.querySelectorAll('[data-session-panel]')) {
    if (SHARED_PANELS.includes(panel.dataset.sessionPanel)) continue;
    if (contains(panel.getBoundingClientRect(), x, y)) return null;
  }
  return { x: (x - rect.left) / rect.width, y: (y - rect.top) / rect.height };
}

function usePointing(enabled, epoch) {
  useEffect(() => {
    if (!enabled) return;
    let pending, timer;
    const send = () => {
      timer = null;
      const point = pointAt(pending.clientX, pending.clientY, pending.target);
      if (point) useSessions.getState().sendPointer({ ...point, epoch });
      pending = null;
    };
    const move = event => {
      pending = event;
      if (!timer) timer = setTimeout(send, 60);
    };
    window.addEventListener('pointermove', move, true);
    return () => {
      window.removeEventListener('pointermove', move, true);
      clearTimeout(timer);
    };
  }, [enabled, epoch]);
}

// A real focusable button outside the inert workspace consumes the first click.
// There is no replay of the gesture once the other musician yields control.
export default function FreeControl({ session, userId, pilot, ready }) {
  const tr = useLocale().locale === 'tr';
  const [mark, setMark] = useState(null);
  const button = useRef(null);
  const down = useRef(null);
  const inFlight = useRef(false);
  const requester = activeRequester(session);
  const requested = requester === userId;
  const editor = canEditSession(session, userId);
  const active = editor && !pilot && ready && !!session.freeControl && (!requester || requested);
  usePointing(editor && !pilot && ready, session.epoch);

  useLayoutEffect(() => {
    if (!active) return;
    const node = button.current;
    let observer, frame;
    const place = () => {
      const area = workspace();
      if (!area) {
        frame = requestAnimationFrame(place);
        return;
      }
      const { left, top, width, height } = area.getBoundingClientRect();
      Object.assign(node.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
      if (!observer && typeof ResizeObserver === 'function') {
        observer = new ResizeObserver(place);
        observer.observe(area);
      }
    };
    place();
    window.addEventListener('resize', place);
    return () => {
      down.current = null;
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', place);
      observer?.disconnect();
    };
  }, [active]);

  const granted = pilot && ready && mark && session.epoch > mark.epoch;
  useEffect(() => {
    if (!mark) return;
    const timer = setTimeout(() => setMark(null), granted ? 1600 : 10000);
    return () => clearTimeout(timer);
  }, [granted, mark]);

  const begin = e => {
    down.current = e.button === 0 && e.isPrimary !== false && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey
      && pointAt(e.clientX, e.clientY, e.target) ? { x: e.clientX, y: e.clientY, epoch: session.epoch } : null;
  };
  const cancel = () => { down.current = null; };
  const moved = e => down.current && Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) > 7;
  const take = async event => {
    event.preventDefault();
    event.stopPropagation();
    const press = down.current;
    const keyboard = event.detail === 0 && !event.clientX && !event.clientY
      && document.activeElement === event.currentTarget && !press;
    const gesture = press && press.epoch === session.epoch && !moved(event) && pointAt(event.clientX, event.clientY, event.target);
    cancel();
    const state = useSessions.getState();
    if ((!keyboard && !gesture) || !active || requested || inFlight.current || state.busy || modalOpen()
        || !state.connected || !state.ready || state.blocked || !state.session?.freeControl
        || state.session.id !== session.id || state.session.epoch !== session.epoch
        || !canEditSession(state.session, userId) || state.session.pilotId === userId || activeRequester(state.session)) return;
    const rect = button.current.getBoundingClientRect();
    setMark({ x: keyboard ? rect.left + rect.width / 2 : event.clientX,
      y: keyboard ? rect.top + rect.height / 2 : event.clientY, epoch: session.epoch });
    inFlight.current = true;
    try {
      if (await state.requestControl() === false) setMark(null);
    } finally { inFlight.current = false; }
  };
  const label = tr ? 'Stüdyo kontrolünü devral' : 'Take studio control';
  return createPortal(<>
    {active && <button ref={button} className="session-takeover" data-session-ui type="button"
      aria-label={label} aria-disabled={requested} onPointerDown={begin} onPointerCancel={cancel}
      onPointerMove={e => { if (moved(e)) cancel(); }} onPointerLeave={e => { if (e.pointerType === 'mouse') cancel(); }} onDragEnter={cancel}
      onDrop={e => { e.preventDefault(); cancel(); }} onClick={take}>
      <span>{requested ? (tr ? 'Kontrol istendi' : 'Control requested') : label}</span>
    </button>}
    {editor && mark && (granted || (active && mark.epoch === session.epoch)) &&
      <div className="session-handoff" data-granted={!!granted} role="status"
        style={{ left: mark.x, top: mark.y, '--label-shift': (Math.min(Math.max(mark.x, 88), window.innerWidth - 88) - mark.x) + 'px' }}>
      <span>{granted ? (tr ? 'Kontrol sende' : 'You have control')
        : (tr ? 'Kontrol bekleniyor…' : 'Waiting for control…')}</span>
    </div>}
  </>, document.body);
}
