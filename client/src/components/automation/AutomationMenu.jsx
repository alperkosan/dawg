import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiClient } from '@/services/api';
import { isAutomation, targetId } from '@/lib/automation/songAutomation';
import { textOf } from '@/lib/automation/targets';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useLocale } from '@/store/useLocaleStore';
import { usePanelsStore } from '@/store/usePanelsStore';
import { closeAutomationMenu, showClip, useAutomationMenu } from './openMenu';
import './AutomationMenu.css';

function Menu({ x, y, target, value }) {
  const { t } = useLocale();
  const box = useRef(null);
  const [at, setAt] = useState({ left: x, top: y });
  const clip = useArrangementStore((s) => s.arrangementClips.find((c) => isAutomation(c) && targetId(c.target) === targetId(target)));

  useLayoutEffect(() => {
    const { offsetWidth, offsetHeight } = box.current;
    setAt({ left: Math.max(8, Math.min(x, window.innerWidth - offsetWidth - 8)), top: Math.max(8, Math.min(y, window.innerHeight - offsetHeight - 8)) });
    box.current.querySelector('button')?.focus();
  }, [x, y]);
  useEffect(() => {
    const outside = (e) => { if (!box.current?.contains(e.target)) closeAutomationMenu(); };
    const key = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      closeAutomationMenu();
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('wheel', outside, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('wheel', outside, true);
      window.removeEventListener('keydown', key, true);
    };
  }, []);

  const reveal = (id) => {
    usePanelsStore.getState().openPanel('arrangement-v2');
    showClip(id);
  };
  const act = (action) => () => {
    closeAutomationMenu();
    action();
  };
  const create = () => {
    showClip(useArrangementStore.getState().addAutomationClip(target, value));
    apiClient.showToast(t('auto.made').replace('{name}', target.label), 'success', 3500);
  };

  return createPortal(
    <div ref={box} className="auto-menu" role="menu" style={at} onContextMenu={(e) => e.preventDefault()} onMouseDown={(e) => e.stopPropagation()}>
      <div className="auto-menu__head"><b>{target.label}</b><span>{textOf(target, value)}</span></div>
      <button type="button" role="menuitem" onClick={act(create)}>{t(clip ? 'auto.another' : 'auto.create')}</button>
      {clip && <button type="button" role="menuitem" onClick={act(() => reveal(clip.id))}>{t('auto.show')}</button>}
    </div>,
    document.body
  );
}

/** Right-click on any control that the song can move. Mounted once. */
export function AutomationMenu() {
  const open = useAutomationMenu((s) => s.open);
  return open && <Menu key={`${open.x},${open.y},${targetId(open.target)}`} {...open} />;
}
