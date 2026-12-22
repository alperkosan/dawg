import { useMemo, useRef } from 'react';
import { useNodeMessages } from '../kit';

const wrap = (x) => x - Math.floor(x);

/**
 * The processor's LFO position in cycles (0..1), for drawing. Call the returned function inside draw().
 * The processor posts { type: 'lfo', phase, time } about 23 times a second; in between (and in silence,
 * when it may sleep) the same rate runs on here and drifts gently onto the posted position.
 */
export function useLfoPhase(effectNode, rate) {
  const live = useRef({ rate, phase: 0, now: 0, post: null });
  live.current.rate = rate;
  useNodeMessages(effectNode, (m) => {
    if (m.type === 'lfo') live.current.post = m;
  });
  return useMemo(() => (now) => {
    const s = live.current;
    const dt = Math.min(0.1, Math.max(0, (now - s.now) / 1000));
    s.now = now;
    s.phase = wrap(s.phase + dt * s.rate);
    const age = s.post && effectNode ? effectNode.context.currentTime - s.post.time : Infinity;
    if (age < 0.3) {
      const off = wrap(s.post.phase + age * s.rate - s.phase + 0.5) - 0.5;
      s.phase = wrap(s.phase + (Math.abs(off) > 0.2 ? off : off * 0.15));
    }
    return s.phase;
  }, [effectNode]);
}
