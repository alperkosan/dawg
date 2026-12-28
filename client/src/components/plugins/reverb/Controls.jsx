import React from 'react';
import { upgrade } from '@/lib/audio/effects/reverb/rules';
import { U } from '../kit/units';
import { controls } from './useValues';

export function Controls({ a, own, words, edits, menu, targets, moves }) {
  const { choose, t, places, percent, time, number } = words;
  const { begin, change, settle, once } = edits;
  const help = {
    decay: choose('Ses bitince yankı ne kadar sürsün?', 'How long should the tail last?'),
    size: choose('Yeri büyütür, yansımalar daha geç döner.', 'Larger spaces give later reflections.'),
    wet: choose('Yalnız yankıyı açar. Asıl ses aynı kalır.', 'Turns up the room. The original stays the same.'),
    lowCut: choose('Yankıya karışan basları azaltır.', 'Reduces bass in the tail.'),
    duck: choose('Ses vururken yankıyı geri çeker.', 'Pulls the room back during each hit.'),
    width: choose('Yankıyı iki yana yayar.', 'Spreads the room across the stereo field.'),
  };
  const control = (key) => {
    const { label, min, max, step } = targets[key], value = a[key];
    const text = key === 'decay' ? time(value, 2) : key === 'preDelay' ? Math.round(1000 * value) + ' ms' :
      controls[key].unit === U.hz ? number(value, key === 'modRate' ? 2 : 0) + ' Hz' : percent(value);
    return <label className="ayar" key={key} onContextMenu={menu(key)}>
      <b>{label}{moves.has(key) && ' ↗'}</b><output>{text}</output>
      <input type="range" name={key} aria-label={label} aria-valuetext={text} min={min} max={max} step={step} value={value}
        style={{ '--value': 100 * (value - min) / (max - min) + '%' }}
        onChange={(e) => change({ [key]: +e.target.value })} onPointerDown={begin} onPointerUp={settle}
        onLostPointerCapture={settle} onPointerCancel={settle} onBlur={settle} onKeyUp={settle} />
      {!!a.engine && <small>{help[key]}</small>}
    </label>;
  };
  if (!a.engine) return <section className="eski">
    <div><strong>{t('legacy')}</strong><span>{choose('Yeni sese geçince odanın tınısı değişir.', 'Switching changes the sound of the room.')}</span>
      <button className="yeni" onClick={() => once(upgrade(own))}>{t('upgrade')}</button></div>
    <div className="ayarlar">
      <label className="ayar"><b>Type</b>
        <select aria-label="Type" value={a.reverbAlgorithm} onChange={(e) => once({ reverbAlgorithm: +e.target.value })}>
          {places.filter((v) => v.id !== 5).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
      </label>
      {Object.keys(controls).filter((k) => !['distance', 'duck'].includes(k)).map(control)}
    </div>
  </section>;
  return <section className="ayarlar" aria-label={t('details')}>
    {Object.keys(help).map(control)}
    <label className="ayar direct"><b>{choose('Yalnız oda duyulsun', 'Room only')}</b>
      <input type="checkbox" checked={!a.direct} onChange={(e) => once({ direct: +!e.target.checked })} />
      <small>{choose('Asıl sesi bu çıkıştan kaldırır.', 'Removes the original from this output.')}</small>
    </label>
  </section>;
}
