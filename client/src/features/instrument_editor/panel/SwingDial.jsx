import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { D, Dial, Screen } from '@/components/plugins/kit';
import { MOST, fromPercent, savedOwnSwing, swingOf, swung, toPercent } from '@/lib/audio/swing';
import { useArrangementStore } from '@/store/useArrangementStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';

const percent = { show: (v) => `${Math.round(toPercent(v))}%`, read: (text) => fromPercent(parseFloat(String(text).replace(',', '.'))) };
const SHOWN = 1100; // ms the screen stays with the swing after the last turn
const EDGE = 0.05;

/** What the swing does to a beat, over the screen of the window for as long as the dial is turned. */
function SwingScreen({ turned, amount, grid, follows }) {
  const seen = useRef({ alpha: 0, amount, at: 0 });
  const draw = (ctx, w, h, now) => {
    const s = seen.current, dt = Math.min(0.05, (now - s.at) / 1000);
    s.at = now;
    const wanted = now - turned.current < SHOWN ? 1 : 0;
    s.alpha += (wanted - s.alpha) * (1 - Math.exp(-dt * (wanted ? 18 : 7)));
    if (s.alpha < 0.004) { s.alpha = 0; s.amount = amount; return; }
    s.amount += (amount - s.amount) * (1 - Math.exp(-dt * 22));

    ctx.globalAlpha = s.alpha;
    ctx.fillStyle = D.SCREEN;
    ctx.fillRect(0, 0, w, h);
    const late = (amount * grid * 15000) / (usePlaybackStore.getState().bpm || 120), steps = 4 * grid;
    D.text(ctx, percent.show(amount), w * EDGE, 34, { size: 26, weight: 700, alpha: 1 });
    D.text(ctx, late < 0.5 ? 'Straight' : `${w < 260 ? '' : `Off-beat ${grid === 2 ? '8ths' : '16ths'}, `}${Math.round(late)} ms late`, w * EDGE, 54, { size: 13, alpha: 0.85 });
    if (follows) D.text(ctx, 'Follows the pattern', w * EDGE, h - 12, { size: 12, alpha: 0.7 });
    const x = (step) => w * EDGE + (step / steps) * w * (1 - 2 * EDGE), top = Math.min(72, h * 0.45), bottom = h - (follows ? 32 : 18);
    for (let step = 0; step <= steps; step += grid) {
      const between = (step / grid) % 2 === 1, from = x(step), to = x(swung(step, s.amount, grid));
      if (between) { ctx.fillStyle = D.hit(0.28); ctx.fillRect(from, top, to - from, bottom - top); }
      ctx.fillStyle = between ? D.hit(1) : D.tone(0.8);
      ctx.fillRect(to - 1.5, top, 3, bottom - top);
    }
  };
  return <div className="inst-swing" aria-hidden="true"><Screen label="Swing" draw={draw} /></div>;
}

/**
 * How late the hits between the beats of this channel come; on a drum kit those of one pad. It follows the pattern
 * until it is turned, and again after a double-click. The red mark on the ring is where the pattern stands.
 */
export function SwingDial({ p, pad, size }) {
  const { amount: common, grid } = swingOf(useArrangementStore((s) => s.patterns[s.activePatternId]));
  const kit = Boolean(p.v.pads), own = kit ? p.v.swing?.[pad?.note] : p.v.swing, amount = own ?? common;
  const box = useRef(null), turned = useRef(-Infinity);
  const [screen, setScreen] = useState(null);
  useLayoutEffect(() => { setScreen(box.current?.closest('.fp')?.querySelector('.fp-screen') || null); }, []);
  const turn = (value) => {
    turned.current = performance.now();
    const next = Math.abs(value - common) < 1e-6 ? undefined : value;
    p.set('swing', kit ? savedOwnSwing({ ...p.v.swing, [pad.note]: next }) : next);
  };
  return (
    <div className="inst-swing-dial" ref={box}>
      <Dial size={size} label="Swing" min={0} max={MOST} unit={percent} value={amount} defaultValue={common} reach={own === undefined ? undefined : common} disabled={kit && !pad} onChange={turn} />
      {screen && createPortal(<SwingScreen turned={turned} amount={amount} grid={grid} follows={own === undefined} />, screen)}
    </div>
  );
}
