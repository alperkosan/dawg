import React, { useState } from 'react';
import { Dial, U } from '@/components/plugins/kit';
import { useLocale } from '@/store/useLocaleStore';

function MacroName({ name, onChange, title }) {
  const [text, setText] = useState(null);
  const commit = () => {
    onChange(text.trim().slice(0, 16));
    setText(null);
  };
  if (text === null) return <button type="button" className="inst-macro__name" title={title} onClick={() => setText(name)}>{name}</button>;
  return (
    <input className="inst-macro__name" autoFocus value={text} maxLength={16} aria-label={title}
      onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setText(null);
      }} />
  );
}

/** Four dials that each move others. Press Assign, turn the dials it should move, done. */
export function Macros({ p }) {
  const { t } = useLocale();
  const { aiming } = p;
  return (
    <div className="inst-macros" data-aiming={aiming !== null || undefined}>
      {p.macros.map((m, i) => {
        if (aiming !== null && aiming !== i) return null;
        const name = m.name || `Macro ${i + 1}`;
        const empty = !m.targets.length;
        return (
          <div className="inst-macro" key={i} data-empty={(empty && aiming === null) || undefined}>
            <Dial size="s" label={name} min={0} max={1} unit={U.pct} defaultValue={0} disabled={empty || aiming === i}
              value={aiming === i ? 1 : m.value} onChange={(value) => p.setMacro(i, { value })} automate={p.place(`macros.${i}.value`)} />
            <MacroName name={name} title={t('plate.rename')} onChange={(text) => p.setMacro(i, { name: text })} />
            <button type="button" className="inst-macro__aim" aria-pressed={aiming === i} title={t('plate.assignHint')}
              onClick={() => p.aim(aiming === i ? null : i)}>{aiming === i ? 'Done' : 'Assign'}</button>
          </div>
        );
      })}
      {aiming !== null && <p>{t('plate.assignHint')}</p>}
    </div>
  );
}
