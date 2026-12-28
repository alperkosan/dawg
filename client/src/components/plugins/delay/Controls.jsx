import React from 'react';
import { OPEN } from '@/lib/audio/effects/delay/rules';
import { controls } from './useValues';
import { U } from '../kit/units';
import { legacy, percent } from './words';

export function Controls({ a, moves, t, locale, menu, begin, change, settle, once }) {
  return <section className="controls" aria-label={t('details')}>
    {Object.entries(controls).map(([key, { min, max, step, unit }]) => {
      const direct = key === 'direct';
      if (direct && !a.engine) return null;
      const label = key === 'wet' && !a.engine ? 'Mix' : t(key);
      const check = direct || key === 'pingPong', value = direct ? 1 - a.direct : a[key], high = key === 'filterFreq', disabled = !a.engine && ['lowCut', 'duck'].includes(key);
      const text = check ? t(value >= 0.5 ? 'on' : 'off') : unit === U.pct ? percent(value, locale) :
        (high ? a.engine && value >= OPEN : value <= 20) ? t('off') : Math.round(value) + ' Hz';
      return <label key={key} className={direct ? 'control direct' : 'control'} onContextMenu={disabled ? undefined : menu(key)}>
        <b className={moves.has(key) ? 'moved' : ''}>{label}{moves.has(key) && ' ↗'}</b><output>{text}</output>
        {check ? <input aria-label={label} type="checkbox" checked={value >= 0.5} onChange={(e) => once({ [key]: direct ? +!e.target.checked : +e.target.checked })} /> :
          <input type="range" className={key} aria-label={label} aria-valuetext={text} min={min} max={key === 'feedbackLeft' && !a.engine ? 1 : max}
            step={step} value={value} disabled={disabled} style={high ? { '--cut': (value >= OPEN ? 0 : 100 * (max - value) / (max - min)) + '%' } : undefined}
            onChange={(e) => change({ [key]: Number(e.target.value) })} onPointerDown={begin} onPointerUp={settle} onPointerCancel={settle} onBlur={settle} onKeyUp={settle} />}
        <small>{t(disabled ? 'newOnly' : key === 'wet' && !a.engine ? 'oldMix' : 'info' + key)}</small>
      </label>;
    })}
    {!a.engine && <div className="legacy">{legacy(a, t, locale)}</div>}
  </section>;
}
