import React, { useRef } from 'react';
import { Switch } from '@/components/plugins/kit';
import { useRecordings } from './useRecordings';
import { outline } from './waves';

const BARS = 64;
const clamp = (x) => Math.max(0, Math.min(1, x));

/** The recording from beginning to end. Where it is touched is where every key begins; held, it stays at that moment. */
export function StartStrip({ osc, start, hold, locale }) {
  useRecordings([osc]);
  const strip = useRef(null);
  const at = start.value || 0;
  const bars = outline(osc.recording, BARS);
  const move = (e) => {
    const box = strip.current.getBoundingClientRect();
    start.onChange(Math.round(clamp((e.clientX - box.left) / box.width) * 100) / 100);
  };
  const tr = locale === 'tr';
  return (
    <div className="inst-rec">
      <div className="inst-rec__strip" ref={strip} role="slider" tabIndex={0} aria-label="Start" data-hold={hold.value || undefined}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(at * 100)}
        title={tr ? 'Her tuş kaydın burasından başlar' : 'Every key begins here in the recording'}
        onPointerDown={(e) => { e.preventDefault(); e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId); move(e); }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && move(e)}
        onDoubleClick={() => start.onChange(0)}
        onKeyDown={(e) => {
          const step = { ArrowRight: 0.01, ArrowUp: 0.01, ArrowLeft: -0.01, ArrowDown: -0.01, PageUp: 0.1, PageDown: -0.1 }[e.key];
          if (!step && e.key !== 'Home') return;
          e.preventDefault();
          e.stopPropagation();
          start.onChange(step ? Math.round(clamp(at + step) * 100) / 100 : 0);
        }}>
        {bars ? bars.map((loud, i) => <i key={i} data-out={i / BARS < at || undefined} style={{ height: `${6 + loud * 94}%` }} />)
          : osc.enabled && <span>{tr ? 'Kayıt yükleniyor' : 'Loading the recording'}</span>}
        <b style={{ left: `${at * 100}%` }} />
      </div>
      <div className="inst-rec__foot">
        <span className="fp-label">Start <span className="fp-value">{Math.round(at * 100)}%</span></span>
        <Switch label="Hold" on={true} off={false} {...hold} />
      </div>
    </div>
  );
}
