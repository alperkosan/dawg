/**
 * SEND ACCEPT BUTTON V3
 *
 * NEW LOGIC:
 * - Shows active track's sends UNDER the target inserts they're connected to
 * - Shows "Connect" button under ALL other available inserts
 * - When you change active track, display updates to show that track's sends
 */

import React from 'react';
import { createPortal } from 'react-dom';
import { useMixerStore } from '@/store/useMixerStore';
import { ArrowUp } from 'lucide-react';
import { CURSORS } from '@/lib/ui/cursorSystem';
import { useLocale } from '@/store/useLocaleStore';
import { wouldLoop } from '@/lib/audio/mixerRoutes';
import { mixerStep } from '@/store/mixerHistory';
import { SendKnob, keepClick } from './SendKnob';
import './SendAcceptButton.css';

export const SendAcceptButton = ({ targetTrack, sourceTrack }) => {
  const { t } = useLocale();
  const { addSend, removeSend, updateSendLevel, toggleSendPreFader, routeToTrack, setSidechain } = useMixerStore.getState();
  const [showMenu, setShowMenu] = React.useState(false);
  const [menuPosition, setMenuPosition] = React.useState({ x: 0, y: 0 });
  const menuRef = React.useRef(null);
  const loops = useMixerStore((s) => Boolean(sourceTrack) && wouldLoop(s.mixerTracks, sourceTrack.id, targetTrack.id));

  React.useEffect(() => {
    const handleClickOutside = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        setShowMenu(false);
      }
    };

    if (showMenu) {
      // Not mousedown: a finger that lets go sends one more, and would close what it has just opened
      document.addEventListener('pointerdown', handleClickOutside);
    }
    return () => document.removeEventListener('pointerdown', handleClickOutside);
  }, [showMenu]);

  // Validation: Check if send is allowed
  const isMasterTarget = targetTrack.type === 'master';
  const isSelf = sourceTrack && sourceTrack.id === targetTrack.id;
  const isSourceMaster = sourceTrack && sourceTrack.type === 'master';

  let disabledReason = null;
  if (isMasterTarget) disabledReason = t('mixer.send.toMaster');
  else if (isSelf) disabledReason = t('mixer.send.self');
  else if (isSourceMaster) disabledReason = t('mixer.send.fromMaster');

  else if (loops && sourceTrack.output !== targetTrack.id && !sourceTrack.sends?.some?.((s) => s.busId === targetTrack.id)) disabledReason = t('mixer.send.loop', { from: sourceTrack.name, to: targetTrack.name });

  const isDisabled = !!disabledReason;

  if (isDisabled) {
    // ✅ FIX: Show disabled state with tooltip instead of hiding (User Feedback)
    return (
      <div className="send-accept-container">
        <div className="send-accept">
          <button
            className="send-accept__arrow disabled"
            title={disabledReason}
            disabled
            style={{ cursor: CURSORS.notAllowed }}
          >
            <ArrowUp size={12} strokeWidth={2.5} />
          </button>
        </div>
      </div>
    );
  }

  // Check parallel send connection
  const activeSends = Array.isArray(sourceTrack.sends) ? sourceTrack.sends : [];
  const existingSend = activeSends.find(s => s.busId === targetTrack.id);
  const isConnected = !!existingSend;

  // Check exclusive routing connection
  const isRouted = sourceTrack.output === targetTrack.id;

  const handleConnect = (e) => {
    e.stopPropagation();
    // Default click: Add Parallel Send (Standard behavior)
    // If routing (Submix) is desired, use Right Click or Menu
    if (!isConnected) {
      mixerStep({ what: 'sendAdd', id: sourceTrack.id }, () => addSend(sourceTrack.id, targetTrack.id, 0.7, false));
    }
  };

  /* REMOVED LOGS and Updated Routed UI */
  const handleContextMenu = (e) => {
    e.preventDefault();
    e.stopPropagation();
    // Fallback: trigger menu here if mouseUp didn't
    setMenuPosition({ x: e.clientX, y: e.clientY });
    setShowMenu(true);
  };

  // There is no right button under a finger: it stays down instead
  const handleHold = (e) => {
    if (e.pointerType === 'mouse') return;
    const { clientX: x, clientY: y } = e;
    const stop = (event) => {
      if (event?.type === 'pointermove' && Math.hypot(event.clientX - x, event.clientY - y) < 10) return;
      clearTimeout(timer);
      for (const name of ['pointermove', 'pointerup', 'pointercancel']) window.removeEventListener(name, stop);
    };
    const timer = setTimeout(() => { stop(); keepClick(true); setMenuPosition({ x, y }); setShowMenu(true); }, 450);
    for (const name of ['pointermove', 'pointerup', 'pointercancel']) window.addEventListener(name, stop);
  };

  const handleMouseUp = (e) => {
    if (e.button === 2) { // Right click
      e.preventDefault();
      e.stopPropagation();
      setMenuPosition({ x: e.clientX, y: e.clientY });
      setShowMenu(true);
    }
  };

  /* ... handlers ... */

  const handleRouteToTrack = (e) => {
    e.stopPropagation();
    mixerStep({ what: 'output', id: sourceTrack.id }, () => routeToTrack(sourceTrack.id, targetTrack.id));
    setShowMenu(false);
  };

  const handleResetRouting = (e) => {
    e.stopPropagation();
    // Reset to master
    mixerStep({ what: 'output', id: sourceTrack.id }, () => routeToTrack(sourceTrack.id, 'master'));
    setShowMenu(false);
  };

  const isListening = (targetTrack.insertEffects || []).some((fx) => fx.type === 'Compressor' && fx.settings?.scEnable && fx.settings.scSourceId === sourceTrack.id);
  const handleSidechain = (e) => {
    e.stopPropagation();
    mixerStep({ what: 'sidechain', id: targetTrack.id }, () => setSidechain(targetTrack.id, isListening ? null : sourceTrack.id));
    setShowMenu(false);
  };

  const handleDisconnect = (e) => {
    e.stopPropagation();
    mixerStep({ what: 'sendRemove', id: sourceTrack.id }, () => removeSend(sourceTrack.id, targetTrack.id));
  };

  const handleLevelChange = (level) => mixerStep({ what: 'sendLevel', id: sourceTrack.id, held: true, of: targetTrack.id }, () => updateSendLevel(sourceTrack.id, targetTrack.id, level));

  const handlePreFaderToggle = (e) => {
    e.stopPropagation();
    mixerStep({ what: 'sendTap', id: sourceTrack.id }, () => toggleSendPreFader(sourceTrack.id, targetTrack.id));
  };

  // Menu Component (Portaled to break stacking contexts)
  const menu = showMenu && createPortal(
    <div
      ref={menuRef}
      className="send-accept__menu"
      style={{ left: menuPosition.x, top: menuPosition.y, zIndex: 99999 }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <button className="send-accept__menu-item" onClick={handleRouteToTrack}>
        <div style={{ width: 8, height: 8, borderRadius: '50%', background: '#22c55e', marginRight: 4 }}></div>
        {t('mixer.send.only')}
      </button>
      <button className="send-accept__menu-item" onClick={handleSidechain}>
        <div style={{ width: 8, height: 8, borderRadius: '50%', background: '#fbbf24', marginRight: 4 }}></div>
        {isListening ? t('mixer.sidechain.off') : t('mixer.sidechain.on', { from: sourceTrack.name, to: targetTrack.name })}
      </button>
      {(isConnected || isRouted) && (
        <>
          <div className="send-accept__menu-separator" />
          {isRouted && (
            <button className="send-accept__menu-item" onClick={handleResetRouting}>
              {t('mixer.send.back')}
            </button>
          )}
          {isConnected && (
            <button className="send-accept__menu-item danger" onClick={() => { handleDisconnect({ stopPropagation: () => { } }); setShowMenu(false); }}>
              {t('mixer.send.remove')}
            </button>
          )}
        </>
      )}
    </div>,
    document.body
  );

  // ✅ CONNECTED (Parallel Send)
  if (isConnected) {
    return (
      <div className="send-accept-container" onClick={(e) => e.stopPropagation()} onPointerDown={handleHold} onContextMenu={handleContextMenu} onMouseUp={handleMouseUp}>
        {menu}
        <div className="send-accept">
          <div className="send-accept__connected">
            {/* Disconnect triangle */}
            <button
              className="send-accept__disconnect-triangle"
              onClick={handleDisconnect}
              onContextMenu={handleContextMenu} // ✅ Ensure context menu works on button
              title={t('mixer.send.remove')}
              aria-label={t('mixer.send.remove')}
              style={{ borderBottomColor: sourceTrack.color || '#60a5fa' }}
            />

            <SendKnob from={sourceTrack} to={targetTrack} level={existingSend.level} onChange={handleLevelChange} />

            {/* Pre/Post fader toggle */}
            <button
              className={`send-accept__pre-post ${existingSend.preFader ? 'pre' : 'post'}`}
              onClick={handlePreFaderToggle}
              title={t(existingSend.preFader ? 'mixer.send.pre' : 'mixer.send.post')}
            >
              {existingSend.preFader ? 'PRE' : 'POST'}
            </button>

          </div>
        </div>
      </div>
    );
  }

  // ✅ ROUTED (Exclusive) - Submix Connection
  if (isRouted) {
    return (
      <div className="send-accept-container" onClick={(e) => e.stopPropagation()} onPointerDown={handleHold} onContextMenu={handleContextMenu} onMouseUp={handleMouseUp}>
        {menu}
        <div className="send-accept">
          <div className="send-accept__connected send-accept__connected--route">
            {/* Reset Routing Triangle - clearly visible */}
            <button
              className="send-accept__disconnect-triangle"
              onClick={handleResetRouting}
              onContextMenu={handleContextMenu}
              onMouseUp={handleMouseUp}
              title={t('mixer.send.back')}
              aria-label={t('mixer.send.back')}
              style={{ borderBottomColor: '#22c55e' }}
            />

            {/* Route Badge */}
            <div
              className="send-accept__pre-post"
              style={{
                color: '#22c55e',
                borderColor: 'rgba(34, 197, 94, 0.3)',
                cursor: CURSORS.default,
                fontSize: 9
              }}
              title={t('mixer.send.routed', { from: sourceTrack.name })}
            >
              ROUTE
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ✅ NOT CONNECTED: Show connect button
  return (
    <div className="send-accept-container" onPointerDown={handleHold} onContextMenu={handleContextMenu}>
      {menu}
      <div className="send-accept">
        <button
          className="send-accept__arrow"
          onClick={handleConnect}
          onContextMenu={handleContextMenu}
          onMouseUp={handleMouseUp}
          title={t('mixer.send.add', { to: targetTrack.name })}
          aria-label={t('mixer.send.add', { to: targetTrack.name })}
        >
          <ArrowUp size={11} strokeWidth={2} />
        </button>
      </div>
    </div>
  );
};

export default SendAcceptButton;
