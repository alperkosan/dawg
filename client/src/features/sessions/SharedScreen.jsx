import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useAuthStore } from '@/store/useAuthStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useMixerStore } from '@/store/useMixerStore';
import { useSessions, onSessionView } from './useSessions';
import {
  SHARED_PANELS, readLayout, readPointer, layoutPatch, applyGridRanges, locatePointer,
} from './sharedView';
import FreeControl from './FreeControl';
import { availableEditors, isSessionPilot } from './sessionRoles';
import { onSessionPointer } from './sessionPointer';
import './SharedScreen.css';

const stores = [usePanelsStore, useArrangementStore, useInstrumentsStore, useMixerStore];
const states = () => stores.map(store => store.getState());
const sameIds = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);
const FRAME_MS = 60;
const REFRESH_MS = 1500;

function positionCursor(cursor, x, y) {
  const chat = document.querySelector('[data-session-chat]')?.getBoundingClientRect();
  if (chat && x >= chat.left && x <= chat.right && y >= chat.top && y <= chat.bottom) {
    cursor.hidden = true;
    return;
  }
  cursor.hidden = false;
  cursor.dataset.flip = String(x > window.innerWidth - 174);
  cursor.dataset.above = String(y > window.innerHeight - 50);
  cursor.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
}

// Separate, ephemeral return channel. A follower can never send a layout or an edit here.
function followPointer(epoch, cursor, userId, pair) {
  let timeout;
  const stop = onSessionPointer(point => {
    if (point?.epoch !== epoch || ![point.x, point.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) return;
    if (point.userId !== userId && !(pair && point.userId == null)) return;
    const rect = document.querySelector('[data-session-workspace] .workspace__main-content')?.getBoundingClientRect();
    if (!rect?.width || !rect.height || document.querySelector('dialog[open], [aria-modal="true"]')) return;
    positionCursor(cursor, rect.left + point.x * rect.width, rect.top + point.y * rect.height);
    clearTimeout(timeout);
    timeout = setTimeout(() => { cursor.hidden = true; }, 1500);
  });
  return () => {
    stop();
    clearTimeout(timeout);
    cursor.hidden = true;
  };
}

function Cursor({ cursor, member, guest = false }) {
  return <div ref={cursor} className="session-pointer" data-guest={guest} hidden aria-hidden="true">
    <svg viewBox="0 0 22 24" width="22" height="24">
      <path d="M2 2 20 15l-9 1-5 6Z" fill="currentColor" stroke="#101519" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
    <span>{member?.displayName || member?.username || 'DAWG'}</span>
  </div>;
}

function EditorPointer({ member, epoch, pair }) {
  const cursor = useRef(null);
  useLayoutEffect(() => followPointer(epoch, cursor.current, member.id, pair), [member.id, epoch, pair]);
  return <Cursor cursor={cursor} member={member} guest />;
}

function broadcast(epoch, send) {
  let n = Date.now() * 100;
  let layoutKey = '';
  let lastFull = -Infinity;
  let lastPointer = null;
  let cursor = null;
  const move = event => { cursor = event.target?.closest?.('[data-session-chat]') ? null : event; };
  const hide = () => { cursor = null; };
  const tick = () => {
    const now = performance.now();
    const full = now - lastFull >= REFRESH_MS;
    const pointer = cursor?.target?.isConnected ? readPointer(cursor.target, cursor.clientX, cursor.clientY) : null;
    const layout = readLayout(...states());
    const key = JSON.stringify(layout);
    const nextPointer = JSON.stringify(pointer);
    if (!full && key === layoutKey && lastPointer === nextPointer) return;
    const packet = { v: 1, n: ++n, epoch, pointer };
    if (layout && (full || key !== layoutKey)) {
      // Long multi-selections are optional. Keep the viewport even on very large projects.
      if (new TextEncoder().encode(key).length > 15000) {
        layout.clips = layout.clips.slice(0, 3);
        layout.channels = layout.channels.slice(0, 3);
        const piano = layout.ranges['piano-roll'];
        if (piano) piano.notes = piano.notes?.slice(0, 3);
      }
      packet.layout = layout;
      lastFull = now;
      layoutKey = key;
    }
    lastPointer = nextPointer;
    send(packet);
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('blur', hide);
  document.addEventListener('pointerleave', hide);
  const interval = setInterval(tick, FRAME_MS);
  tick();
  return () => {
    clearInterval(interval);
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('blur', hide);
    document.removeEventListener('pointerleave', hide);
  };
}

function follow(epoch, cursor, stream) {
  let layout = stream.layout;
  let pointer;
  let frame;
  let lastWindows = '';
  let freshAt = 0;
  function drawPointer() {
    const pos = locatePointer(pointer);
    if (pos) positionCursor(cursor, pos.x, pos.y);
    else cursor.hidden = true;
  }
  function apply() {
    const [windows, arrangement, instruments, mixer] = states();
    const patch = layoutPatch(layout, windows, arrangement, instruments, mixer);
    if (!patch) return;
    const key = JSON.stringify([layout.panels, layout.full, layout.instrument, layout.piano, windows.workspace]);
    if (arrangement.activePatternId !== patch.arrangement.activePatternId
      || !sameIds(arrangement.selectedClipIds, patch.arrangement.selectedClipIds)) {
      useArrangementStore.setState(patch.arrangement);
    }
    if (key !== lastWindows || patch.windows.pianoRollInstrumentId !== windows.pianoRollInstrumentId
        || patch.windows.pianoRollClipId !== usePanelsStore.getState().pianoRollClipId
        || patch.windows.instrumentEditorId !== windows.instrumentEditorId) {
      lastWindows = key;
      usePanelsStore.setState(patch.windows);
    }
    if (!sameIds(instruments.selectedChannels, patch.channels)) useInstrumentsStore.setState({ selectedChannels: patch.channels });
    if (mixer.activeChannelId !== patch.channel) useMixerStore.setState({ activeChannelId: patch.channel });
    // The window is resized first. A lazy editor may still be loading, so retry on refresh.
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      applyGridRanges(layout.ranges);
      drawPointer();
    });
  }
  const stop = onSessionView(packet => {
    if (packet?.v !== 1 || packet.epoch !== epoch || !Number.isSafeInteger(packet.n) || packet.n <= stream.n) return;
    stream.n = packet.n;
    freshAt = performance.now();
    pointer = packet.pointer;
    if (packet.layout) {
      layout = stream.layout = packet.layout;
      apply();
    } else drawPointer();
  });
  if (layout) apply();
  const resize = usePanelsStore.subscribe((state, previous) => {
    if (layout && state.workspace !== previous.workspace) apply();
  });
  const interval = setInterval(() => {
    if (performance.now() - freshAt > REFRESH_MS * 2) cursor.hidden = true;
    else if (layout) {
      applyGridRanges(layout.ranges);
      drawPointer();
    }
  }, 250);
  return () => {
    stop();
    resize();
    clearInterval(interval);
    cancelAnimationFrame(frame);
    cursor.hidden = true;
  };
}

// Inert keeps pointer, drop and keyboard navigation away from editor surfaces. Also
// stop global hotkeys when the last focus was the body. Session and account UI remain local.
function lockStudio() {
  const workspace = document.querySelector('[data-session-workspace]');
  if (!workspace) return;
  const inert = workspace.hasAttribute('inert');
  workspace.setAttribute('inert', '');
  const key = event => {
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'l') return;
    if (event.target?.closest?.('[data-session-chat], [data-session-ui] input, [data-session-ui] textarea')) return;
    if (event.target?.closest?.('[data-session-ui], .app-header')
        && ['Enter', ' ', 'Tab', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.stopImmediatePropagation();
    if (event.key.length === 1 && (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() === 's')) {
      event.preventDefault();
    }
  };
  window.addEventListener('keydown', key, true);
  return () => {
    if (!inert) workspace.removeAttribute('inert');
    window.removeEventListener('keydown', key, true);
  };
}

export default function SharedScreen() {
  const session = useSessions(s => s.session);
  const ready = useSessions(s => s.ready && s.connected && !s.blocked);
  const userId = useAuthStore(s => s.user?.id);
  const cursor = useRef(null);
  const stream = useRef(null);
  const { id, pilotId, epoch } = session ?? {};
  const pilot = isSessionPilot(session, userId);
  const leader = session?.members?.find(member => member.id === pilotId);

  useLayoutEffect(() => {
    if (!id) return;
    // This snapshot survives connection and control changes for the whole room.
    // Leave local settings alone and restore only the shared windows on exit.
    const own = usePanelsStore.getState();
    usePanelsStore.setState({ sharingSession: true });
    return () => {
      const current = usePanelsStore.getState();
      const panels = { ...current.panels };
      for (const key of SHARED_PANELS) if (own.panels[key]) panels[key] = own.panels[key];
      const extra = current.panelStack.filter(key => !own.panelStack.includes(key) && !SHARED_PANELS.includes(key));
      usePanelsStore.setState({
        sharingSession: false, panels, panelStack: [...own.panelStack, ...extra],
        fullscreenPanel: own.fullscreenPanel, behindFullscreen: own.behindFullscreen, fullscreenHistory: own.fullscreenHistory,
        minimizedPanels: Object.values(panels).filter(p => p.isMinimized),
        pianoRollInstrumentId: own.pianoRollInstrumentId, pianoRollClipId: own.pianoRollClipId, instrumentEditorId: own.instrumentEditorId,
      });
    };
  }, [id]);

  useLayoutEffect(() => {
    if (!id || !ready || !pilot) return lockStudio();
  }, [id, ready, pilot]);

  useLayoutEffect(() => {
    if (!id || !ready || !userId) return;
    if (pilot) return broadcast(epoch, packet => useSessions.getState().sendView(packet));
    if (stream.current?.id !== id || stream.current?.epoch !== epoch || stream.current?.userId !== userId) {
      stream.current = { id, epoch, userId, n: -1 };
    }
    return follow(epoch, cursor.current, stream.current);
  }, [id, epoch, ready, pilot, userId]);

  if (!id || !userId) return null;
  return <>
    <FreeControl key={id} session={session} userId={userId} pilot={pilot} ready={ready} />
    {ready && createPortal(
      pilot ? availableEditors(session, userId).map(member =>
        <EditorPointer key={member.id} member={member} epoch={epoch} pair={session.members.length === 2} />)
        : <Cursor cursor={cursor} member={leader} />,
      document.body,
    )}
  </>;
}
