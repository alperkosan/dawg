import React from 'react';
import { MOST, fromPercent, swingOf, toPercent } from '@/lib/audio/swing';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useLocale } from '@/store/useLocaleStore';

/** The swing of the open pattern, in its menu. Channels with a swing of their own keep it (instrument window). */
export function PatternSwing({ patternId }) {
  const { t } = useLocale();
  const { amount, grid } = swingOf(useArrangementStore((s) => s.patterns[patternId]));
  const change = (values) => useArrangementStore.getState().setPatternSwing(patternId, values);
  const shown = Math.round(toPercent(amount));
  return (
    <div className="pattern-swing" title={t('rack.swingHint')}>
      <span>{t('rack.swing')}</span>
      <output>{shown}%</output>
      <input type="range" min={50} max={toPercent(MOST)} step={1} value={shown} aria-label={t('rack.swing')} aria-valuetext={`${shown}%`}
        style={{ '--at': `${(amount / MOST) * 100}%` }}
        onChange={(e) => change({ amount: fromPercent(Number(e.target.value)) })} onDoubleClick={() => change({ amount: 0 })} />
      <div role="group" aria-label={t('rack.swingGrid')}>
        {[1, 2].map((value) => (
          <button key={value} type="button" aria-pressed={grid === value} onClick={() => change({ grid: value })}>{t(value === 1 ? 'rack.swing16' : 'rack.swing8')}</button>
        ))}
      </div>
    </div>
  );
}
