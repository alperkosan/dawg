import React, { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { useLocale } from '@/store/useLocaleStore';
import { drawKick } from './Scene';

/** The first control of a box has the keys, and Tab stays inside. */
function useBox(root) {
  useEffect(() => { root.current?.querySelector('[aria-checked=true], input, button')?.focus({ preventScroll: true }); }, [root]);
  return (e) => {
    if (e.key !== 'Tab') return;
    const all = [...root.current.querySelectorAll('button:not(:disabled), input')], at = all.indexOf(document.activeElement), next = e.shiftKey ? at - 1 : at + 1;
    e.preventDefault();
    all[(next + all.length) % all.length]?.focus();
  };
}

/** In which channels is the kick? Nothing changes before Done. */
export function KickChannels({ status, chosen, onDone, onClose }) {
  const { t } = useLocale(), root = useRef(null), keys = useBox(root), [ids, setIds] = useState(status.kicks);
  const flip = (id) => setIds((now) => (now.includes(id) ? now.filter((k) => k !== id) : [...now, id]));
  return (
    <div ref={root} className="room-box is-channels fp-nodrag" role="dialog" aria-label={t('room.whom')} onKeyDown={keys}>
      <h3>{t('room.whom')}</h3>
      {status.kicks.length > 0 && <p>{t(chosen.length ? 'room.byYou' : 'room.byItself')}</p>}
      <div className="room-channels">
        {[...status.candidates].sort((a, b) => b.kick - a.kick || b.level - a.level).map((c) => <label key={c.id}><input type="checkbox" checked={ids.includes(c.id)} onChange={() => flip(c.id)} /><span>{c.name}</span></label>)}
      </div>
      <div className="room-ends">
        {chosen.length > 0 && <button type="button" className="room-plain" onClick={() => onDone([])}>{t('room.letIt')}</button>}
        <button type="button" className="room-plain" onClick={onClose}>{t('room.cancel')}</button>
        <button type="button" className="room-done" disabled={!ids.length} onClick={() => onDone(status.candidates.map((c) => c.id).filter((id) => ids.includes(id)))}>{t('room.done')}</button>
      </div>
    </div>
  );
}

function Shape({ peaks }) {
  const canvas = useRef(null);
  useEffect(() => { if (peaks) drawKick(canvas.current, peaks); }, [peaks]);
  return <canvas ref={canvas} width="148" height="44" aria-hidden="true" />;
}

/** Other sounds in place of the kick. A press puts one in the song and plays it; only Keep makes it stay. */
export function OtherKicks({ list, on, seeking, name, onTry, onKeep, onClose }) {
  const { t } = useLocale(), root = useRef(null), keys = useBox(root);
  const move = (e) => {
    const dir = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!dir || e.target.getAttribute('role') !== 'radio') return keys(e);
    e.preventDefault();
    e.stopPropagation();
    const all = [...root.current.querySelectorAll('[role=radio]')], next = all[(all.indexOf(e.target) + dir + all.length) % all.length];
    next.focus();
    next.click();
    return undefined;
  };
  return (
    <div ref={root} className="room-box is-kicks fp-nodrag" role="dialog" aria-label={t('room.other')} onKeyDown={move}>
      <h3>{t('room.instead', { name })}</h3>
      <p>{t('room.keepHint', { name })}</p>
      <div className="room-kicks" role="radiogroup" aria-label={t('room.other')}>
        {list.map((kick) => (
          <button key={kick.id} type="button" role="radio" aria-checked={kick.id === on} tabIndex={kick.id === on ? 0 : -1} onClick={() => onTry(kick.id)}>
            <Play size={12} fill="currentColor" strokeWidth={0} aria-hidden="true" /><span>{kick.name || t('room.ownKick')}</span><Shape peaks={kick.peaks} />
          </button>
        ))}
      </div>
      {seeking && <p role="status">{t('room.seeking')}</p>}
      {!seeking && list.length < 2 && <p role="status">{t('room.noOther')}</p>}
      <div className="room-ends">
        <button type="button" className="room-plain" onClick={onClose}>{t('room.cancel')}</button>
        <button type="button" className="room-done" disabled={on === 'own'} onClick={onKeep}>{t('room.keep')}</button>
      </div>
    </div>
  );
}
