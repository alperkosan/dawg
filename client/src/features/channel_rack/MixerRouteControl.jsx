import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, Plus, Check, VolumeX } from 'lucide-react';
import { useMixerStore } from '@/store/useMixerStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { mixerStep } from '@/store/mixerHistory';
import { useLocale } from '@/store/useLocaleStore';
import { setGlobalCursor, clearGlobalCursor } from '@/lib/ui/cursorSystem';

/**
 * Multi-Function Channel Rack Mixer Route Control
 * - Scroll wheel: step through Master / 01 / 02 / ...
 * - Vertical drag: FL Studio-style scrub with portaled live HUD
 * - Single click: portaled popover (pick any track, create & route new track, or jump to Mixer)
 * - Double click / Right click: instant jump & focus in Mixer
 */
export const MixerRouteControl = ({
  instrumentId,
  currentTrackId,
  mutedAt = null,
  onOpenInMixer,
}) => {
  const { t } = useLocale();
  const mixerTracks = useMixerStore(state => state.mixerTracks);
  const addTrack = useMixerStore(state => state.addTrack);
  const route = useInstrumentsStore(state => state.routeInstrumentToTrack);
  const routeInstrumentToTrack = useCallback((id, trackId) => mixerStep({ what: 'instrument', id: trackId, held: true, of: id }, () => route(id, trackId)), [route]);

  const [isOpen, setIsOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragHudPos, setDragHudPos] = useState(null);

  const btnRef = useRef(null);
  const popoverRef = useRef(null);
  const dragRef = useRef({
    active: false,
    moved: false,
    startY: 0,
    startIndex: 0,
    lastIndex: 0,
  });

  // Build ordered routable track list: [Master (M), Track 01, Track 02, ...]
  const routeOptions = useMemo(() => {
    const masterTrack = mixerTracks.find(t => t.id === 'master' || t.type === 'master');
    const inserts = mixerTracks.filter(t => t.id !== 'master' && t.type !== 'master');

    const list = [];
    if (masterTrack) {
      list.push({
        id: masterTrack.id,
        badge: 'M',
        name: masterTrack.name || 'Master',
        color: masterTrack.color || 'var(--zenith-accent-warm)',
        isMaster: true,
      });
    }
    inserts.forEach((t, idx) => {
      list.push({
        id: t.id,
        badge: String(idx + 1).padStart(2, '0'),
        name: t.name || `Track ${idx + 1}`,
        color: t.color || 'var(--zenith-accent-cool)',
        isMaster: false,
      });
    });
    return list;
  }, [mixerTracks]);

  const currentIndex = useMemo(() => {
    const idx = routeOptions.findIndex(opt => opt.id === currentTrackId);
    return idx >= 0 ? idx : 0;
  }, [routeOptions, currentTrackId]);

  const currentOption = routeOptions[currentIndex] || {
    id: currentTrackId,
    badge: '01',
    name: 'Track 1',
    color: 'var(--zenith-accent-cool)',
    isMaster: false,
  };

  const mutedName = mutedAt && (routeOptions.find(opt => opt.id === mutedAt)?.name || mutedAt);
  const unmute = () => mixerStep({ what: 'mute', id: mutedAt }, () => useMixerStore.getState().toggleMute(mutedAt));

  const applyRouteByIndex = useCallback((nextIdx) => {
    if (!routeOptions.length) return;
    const clamped = Math.max(0, Math.min(routeOptions.length - 1, nextIdx));
    const target = routeOptions[clamped];
    if (target && target.id !== currentTrackId) {
      routeInstrumentToTrack(instrumentId, target.id);
    }
  }, [routeOptions, currentTrackId, routeInstrumentToTrack, instrumentId]);

  const openPopover = useCallback(() => {
    if (!btnRef.current) return;
    const rect = btnRef.current.getBoundingClientRect();
    const popW = 216;
    const popH = 264;
    const left = Math.min(
      Math.max(8, rect.left),
      Math.max(8, window.innerWidth - popW - 10)
    );
    const openAbove = rect.bottom + popH + 8 > window.innerHeight;
    const top = openAbove
      ? Math.max(8, rect.top - popH - 6)
      : Math.min(window.innerHeight - popH - 8, rect.bottom + 6);

    setPopoverPos({ left, top });
    setIsOpen(true);
  }, []);

  // Close popover on outside click / Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e) => {
      if (
        popoverRef.current && !popoverRef.current.contains(e.target) &&
        btnRef.current && !btnRef.current.contains(e.target)
      ) {
        setIsOpen(false);
      }
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [isOpen]);

  // Vertical drag scrub + click detection
  const handleMouseDown = useCallback((e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const startIndex = currentIndex;
    dragRef.current = {
      active: true,
      moved: false,
      startY: e.clientY,
      startIndex,
      lastIndex: startIndex,
    };

    const handleMove = (ev) => {
      if (!dragRef.current.active) return;
      const deltaY = dragRef.current.startY - ev.clientY; // Drag UP = higher track #
      if (!dragRef.current.moved && Math.abs(deltaY) >= 5) {
        dragRef.current.moved = true;
        setIsOpen(false);
        setIsDragging(true);
        setGlobalCursor('resizeNS');
        if (btnRef.current) {
          const r = btnRef.current.getBoundingClientRect();
          setDragHudPos({ x: r.left + r.width / 2, y: r.top - 8 });
        }
      }
      if (dragRef.current.moved) {
        const stepDelta = Math.trunc(deltaY / 14);
        const nextIdx = Math.max(
          0,
          Math.min(routeOptions.length - 1, dragRef.current.startIndex + stepDelta)
        );
        if (nextIdx !== dragRef.current.lastIndex) {
          dragRef.current.lastIndex = nextIdx;
          const target = routeOptions[nextIdx];
          if (target) {
            routeInstrumentToTrack(instrumentId, target.id);
          }
        }
      }
    };

    const handleUp = () => {
      const wasDrag = dragRef.current.moved;
      dragRef.current.active = false;
      setIsDragging(false);
      setDragHudPos(null);
      clearGlobalCursor();
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);

      if (!wasDrag) {
        setIsOpen(prev => {
          if (prev) return false;
          openPopover();
          return true;
        });
      }
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
  }, [currentIndex, routeOptions, routeInstrumentToTrack, instrumentId, openPopover]);

  // Alt only: a plain wheel scrolls the list, and the chips pass under the pointer while it does
  const handleWheel = useCallback((e) => {
    if (!e.altKey) return;
    e.stopPropagation();
    const dir = e.deltaY < 0 ? 1 : -1;
    applyRouteByIndex(currentIndex + dir);
  }, [applyRouteByIndex, currentIndex]);

  const handleDoubleClick = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsOpen(false);
    onOpenInMixer?.(currentOption.id);
  }, [onOpenInMixer, currentOption.id]);

  const handleContextMenu = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsOpen(false);
    onOpenInMixer?.(currentOption.id);
  }, [onOpenInMixer, currentOption.id]);

  const handleCreateAndRoute = useCallback(() => {
    mixerStep({ what: 'add' }, () => {
      const newTrackId = addTrack('track');
      if (newTrackId) route(instrumentId, newTrackId);
    });
    setIsOpen(false);
  }, [addTrack, route, instrumentId]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`instrument-row__route-chip ${currentOption.isMaster ? 'is-master' : ''} ${mutedAt ? 'is-muted' : ''} ${isOpen || isDragging ? 'is-active' : ''}`}
        onMouseDown={handleMouseDown}
        onWheel={handleWheel}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
        title={`${mutedAt ? `${t('rack.mutedInMixer', { name: mutedName })}\n` : ''}Mikser: ${currentOption.name} (${currentOption.badge})\nTıkla: Kanal seç • Sürükle veya Alt+Tekerlek: Değiştir • Çift/Sağ Tık: Mikserde Aç`}
      >
        {currentOption.badge}
      </button>

      {/* Live drag scrub HUD */}
      {isDragging && dragHudPos && typeof document !== 'undefined' && createPortal(
        <div
          className="mixer-route-hud"
          style={{
            left: `${dragHudPos.x}px`,
            top: `${dragHudPos.y}px`,
          }}
        >
          <span
            className="mixer-route-hud__dot"
            style={{ backgroundColor: currentOption.color }}
          />
          <span className="mixer-route-hud__code">{currentOption.badge}</span>
          <span className="mixer-route-hud__name">{currentOption.name}</span>
        </div>,
        document.body
      )}

      {/* Portaled Multi-Function Route Popover */}
      {isOpen && popoverPos && typeof document !== 'undefined' && createPortal(
        <div
          ref={popoverRef}
          className="mixer-route-popover"
          style={{
            left: `${popoverPos.left}px`,
            top: `${popoverPos.top}px`,
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="mixer-route-popover__header">
            <span className="mixer-route-popover__title">Mikser kanalı</span>
            <button
              type="button"
              className="mixer-route-popover__jump"
              onClick={() => {
                setIsOpen(false);
                onOpenInMixer?.(currentOption.id);
              }}
              title="Bu kanalı mikserde aç ve odakla"
            >
              <span>Mikserde aç</span>
              <ExternalLink size={11} />
            </button>
          </div>

          {mutedAt && (
            <button type="button" className="mixer-route-popover__muted" onClick={unmute}>
              <VolumeX size={13} />
              <span>{t('rack.mutedInMixer', { name: mutedName })}</span>
              <strong>{t('rack.unmute')}</strong>
            </button>
          )}

          <div className="mixer-route-popover__list">
            {routeOptions.map((opt) => {
              const isSelected = opt.id === currentOption.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`mixer-route-popover__item ${isSelected ? 'is-selected' : ''}`}
                  onClick={() => {
                    routeInstrumentToTrack(instrumentId, opt.id);
                    setIsOpen(false);
                  }}
                >
                  <span
                    className="mixer-route-popover__dot"
                    style={{ backgroundColor: opt.color }}
                  />
                  <span className={`mixer-route-popover__code ${opt.isMaster ? 'is-master' : ''}`}>
                    {opt.badge}
                  </span>
                  <span className="mixer-route-popover__name">{opt.name}</span>
                  {isSelected && <Check size={12} className="mixer-route-popover__check" />}
                </button>
              );
            })}
          </div>

          <div className="mixer-route-popover__footer">
            <button
              type="button"
              className="mixer-route-popover__new"
              onClick={handleCreateAndRoute}
            >
              <Plus size={12} />
              <span>Yeni kanal</span>
            </button>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

export default MixerRouteControl;
