import React from 'react';
import { Knob } from '@/components/controls/base/Knob';
import { openAutomationMenu } from '@/components/automation/openMenu';
import { useHeard } from '@/lib/automation/heard';
import { targetOf } from '@/lib/automation/targets';
import { useLocale } from '@/store/useLocaleStore';
import { U } from '@/components/plugins/kit/units';

/**
 * The browser clicks what the places of pressing and letting go have in common. Turned and let go over the strip, the knob
 * would choose that channel, and with the other channel chosen the knob itself is gone.
 */
export function keepClick(touch = false) {
  const stop = (e) => e.stopPropagation();
  window.addEventListener('click', stop, { capture: true, once: true });
  // After a tap the click takes a moment
  window.addEventListener(touch ? 'pointerup' : 'mouseup', () => setTimeout(() => window.removeEventListener('click', stop, true), touch ? 350 : 0), { capture: true, once: true });
}

/** How much of a channel goes to another one. Right-click: an automation clip; the routing menu is on the rest of the slot. */
export function SendKnob({ from, to, level, onChange }) {
  const { t } = useLocale();
  const target = targetOf({ kind: 'channel', channelId: from.id, key: `send.${to.id}`, owner: `${from.name} → ${to.name}` }, { label: t('auto.send'), min: 0, max: 1, unit: U.pct });
  const heard = useHeard(target, level);
  return (
    <>
      <div
        className="send-accept__knob-container"
        onPointerDownCapture={(e) => { if (e.pointerType !== 'mouse') keepClick(true); }}
        onMouseDownCapture={() => keepClick()}
        onContextMenu={(e) => openAutomationMenu(e, target, level)}
        onMouseUp={(e) => { if (e.button === 2) e.stopPropagation(); }}
      >
        <Knob value={heard * 100} min={0} max={100} onChange={(x) => onChange(x / 100)} size={24} showValue={false} variant="mixer" aria-label={`${from.name} → ${to.name}, send`} />
      </div>
      <div className="send-accept__level">{Math.round(heard * 100)}</div>
    </>
  );
}
