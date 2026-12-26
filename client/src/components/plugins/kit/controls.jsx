import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { openAutomationMenu } from '@/components/automation/openMenu';
import { useHeard } from '@/lib/automation/heard';
import { targetOf } from '@/lib/automation/targets';
import { U, clamp, fromPos, toPos } from './units';

/**
 * What the song can do with a control. `automate` comes from `bind` and says which one it is; without it nothing happens.
 * A right-click offers an automation clip, and while the song moves the control it shows where it stands.
 */
function useAutomation(automate, control, value) {
  const target = automate ? targetOf(automate, control) : null;
  const heard = useHeard(target, value);
  return { heard, onContextMenu: target ? (e) => openAutomationMenu(e, target, value) : undefined };
}

/** Shared drag / wheel / keyboard / double-click behaviour for Dial and Fader. */
function useValueDrag({ value, min, max, curve, step, defaultValue, onChange, horizontal, travel = 200, disabled }) {
  const ref = useRef(null);
  const state = useRef({});
  state.current = { ...state.current, value, onChange, disabled };
  const [active, setActive] = useState(false);

  const emit = (pos) => {
    let next = fromPos(pos, min, max, curve);
    if (step) next = clamp(Math.round(next / step) * step, min, max);
    if (next !== state.current.value) state.current.onChange?.(next);
  };
  const pos = () => toPos(state.current.value ?? min, min, max, curve);
  const nudge = (dir, fine) => {
    if (step) {
      const next = clamp((state.current.value ?? min) + dir * step, min, max);
      if (next !== state.current.value) state.current.onChange?.(next);
    } else emit(pos() + dir * (fine ? 0.002 : 0.01));
  };
  const nudgeRef = useRef(nudge);
  nudgeRef.current = nudge;

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const wheel = (e) => {
      if (state.current.disabled) return;
      e.preventDefault();
      e.stopPropagation();
      const delta = e.deltaY || e.deltaX;
      if (delta) nudgeRef.current(delta < 0 ? 1 : -1, e.shiftKey);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  return {
    ref, active,
    handlers: disabled ? {} : {
      onPointerDown: (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        state.current.drag = { x: e.clientX, y: e.clientY, pos: pos() };
        setActive(true);
      },
      onPointerMove: (e) => {
        const d = state.current.drag;
        if (!d) return;
        const moved = horizontal ? e.clientX - d.x : d.y - e.clientY;
        d.x = e.clientX;
        d.y = e.clientY;
        d.pos = clamp(d.pos + (moved / travel) * (e.shiftKey ? 0.12 : 1), 0, 1);
        emit(d.pos);
      },
      onPointerUp: () => { state.current.drag = null; setActive(false); },
      onPointerCancel: () => { state.current.drag = null; setActive(false); },
      onDoubleClick: () => defaultValue !== undefined && state.current.onChange?.(defaultValue),
      onKeyDown: (e) => {
        const dir = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
        if (dir) { e.preventDefault(); e.stopPropagation(); nudge(dir, e.shiftKey); }
      },
    },
  };
}

/** Printed value under a control. Click to type. */
function Value({ value, unit, min, max, onChange, label, disabled }) {
  const [text, setText] = useState(null);
  const commit = () => {
    const parsed = unit.read(text);
    if (Number.isFinite(parsed)) onChange?.(clamp(parsed, min, max));
    setText(null);
  };
  if (text !== null) {
    return (
      <input
        className="fp-value fp-value--edit" autoFocus value={text} aria-label={`${label} value`}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setText(null);
        }}
      />
    );
  }
  return (
    <button type="button" className="fp-value" disabled={disabled} title="Click to type a value"
      onClick={() => setText(unit.show(value))}>
      {unit.show(value)}
    </button>
  );
}

const DIAL = { s: 38, m: 50, l: 76 };
const TICKS = 23;

/**
 * Knob. Sizes: l = the one or two controls people reach for first, m = normal, s = secondary.
 * Drag up/down, Shift for fine, wheel, arrow keys, double-click to reset, click the value to type.
 */
export function Dial({ label, value, min, max, defaultValue, onChange, unit = U.num, size = 'm', curve, step, bipolar, disabled, reach, automate }) {
  const own = typeof value === 'number' && Number.isFinite(value) ? value : (defaultValue ?? min);
  const { ref, handlers, active } = useValueDrag({ value: own, min, max, curve, step, defaultValue, onChange, disabled });
  const { heard, onContextMenu } = useAutomation(automate, { label, min, max, curve, step, unit }, own);
  const safe = active ? own : heard;
  const d = DIAL[size];
  const ring = size === 'l' ? 13 : 9;
  const box = d + ring * 2;
  const c = box / 2;
  const pos = toPos(safe, min, max, curve);
  const centered = bipolar ?? (min < 0 && max > 0 && Math.abs(min + max) < 1e-6);
  const from = centered ? Math.min(0.5, pos) : 0;
  const to = centered ? Math.max(0.5, pos) : pos;
  // `reach`: where a macro takes this dial, printed on the ring in red
  const far = typeof reach === 'number' ? toPos(clamp(reach, min, max), min, max, curve) : null;
  const angle = (x) => (-135 + x * 270) * Math.PI / 180;
  const at = (x, r) => [c + Math.sin(angle(x)) * r, c - Math.cos(angle(x)) * r];

  return (
    <div className={`fp-dial fp-dial--${size}`} onContextMenu={onContextMenu} data-active={active || undefined} data-disabled={disabled || undefined}>
      <span className="fp-label">{label}</span>
      <div ref={ref} className="fp-dial__knob" role="slider" tabIndex={disabled ? -1 : 0}
        aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={safe} aria-valuetext={unit.show(safe)}
        {...handlers}>
        <svg width={box} height={box} aria-hidden="true">
          {Array.from({ length: TICKS }, (_, i) => {
            const x = i / (TICKS - 1);
            const [x1, y1] = at(x, d / 2 + 3.5);
            const [x2, y2] = at(x, d / 2 + ring - 1);
            const on = x >= from - 0.004 && x <= to + 0.004;
            const reached = far !== null && x >= Math.min(pos, far) - 0.004 && x <= Math.max(pos, far) + 0.004;
            return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} className={`fp-tick ${on ? 'fp-tick--on' : ''} ${reached ? 'fp-tick--reach' : ''}`} />;
          })}
          <circle cx={c} cy={c} r={d / 2} className="fp-disc" />
          <line
            x1={at(pos, d * 0.17)[0]} y1={at(pos, d * 0.17)[1]}
            x2={at(pos, d / 2 - 3)[0]} y2={at(pos, d / 2 - 3)[1]}
            className="fp-pointer" strokeWidth={size === 'l' ? 4 : 3}
          />
        </svg>
      </div>
      <Value {...{ value: safe, unit, min, max, onChange, label, disabled }} />
    </div>
  );
}

/** Straight fader; `vertical` for band levels, horizontal otherwise. */
export function Fader({ label, value, min, max, defaultValue, onChange, unit = U.num, curve, step, vertical, length = vertical ? 120 : 160, disabled, reach, automate }) {
  const own = typeof value === 'number' && Number.isFinite(value) ? value : (defaultValue ?? min);
  const { ref, handlers, active } = useValueDrag({ value: own, min, max, curve, step, defaultValue, onChange, disabled, horizontal: !vertical, travel: length });
  const { heard, onContextMenu } = useAutomation(automate, { label, min, max, curve, step, unit }, own);
  const safe = active ? own : heard;
  const pos = toPos(safe, min, max, curve) * 100;
  const zero = min < 0 && max > 0 ? toPos(0, min, max, curve) * 100 : 0;
  const [a, b] = [Math.min(zero, pos), Math.max(zero, pos)];
  return (
    <div className={`fp-fader ${vertical ? 'fp-fader--v' : ''}`} onContextMenu={onContextMenu} data-disabled={disabled || undefined}>
      <span className="fp-label">{label}</span>
      <div ref={ref} className="fp-fader__track" role="slider" tabIndex={disabled ? -1 : 0}
        aria-label={label} aria-orientation={vertical ? 'vertical' : 'horizontal'}
        aria-valuemin={min} aria-valuemax={max} aria-valuenow={safe} aria-valuetext={unit.show(safe)}
        style={vertical ? { height: length } : { width: length }} {...handlers}>
        <i style={vertical ? { bottom: `${a}%`, height: `${b - a}%` } : { left: `${a}%`, width: `${b - a}%` }} />
        {typeof reach === 'number' && !vertical && <u style={{ left: `${toPos(clamp(reach, min, max), min, max, curve) * 100}%` }} />}
        <b style={vertical ? { bottom: `${pos}%` } : { left: `${pos}%` }} />
      </div>
      <Value {...{ value: safe, unit, min, max, onChange, label, disabled }} />
    </div>
  );
}

/** Choose one of a few. options: [{ value, label, title? }] */
export function Segments({ label, value, onChange, options, disabled, automate }) {
  const { heard, onContextMenu } = useAutomation(automate, { label: label || automate?.key, options }, value);
  return (
    <div className="fp-field" onContextMenu={onContextMenu}>
      {label && <span className="fp-label">{label}</span>}
      <div className="fp-segments" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button key={String(o.value)} type="button" role="radio" aria-checked={o.value === heard} title={o.title}
            disabled={disabled} onClick={() => onChange?.(o.value)}>{o.label}</button>
        ))}
      </div>
    </div>
  );
}

/** On/off. Stores 1 / 0 by default; pass on/off to store something else. */
export function Switch({ label, value, onChange, on = 1, off = 0, title, disabled, automate }) {
  const { heard, onContextMenu } = useAutomation(automate, { label, options: [{ value: off, label: 'Off' }, { value: on, label: 'On' }] }, value === true ? on : value);
  const checked = heard === on || heard === true;
  return (
    <button type="button" className="fp-switch" role="switch" aria-checked={checked} title={title} disabled={disabled}
      onContextMenu={onContextMenu} onClick={() => onChange?.(checked ? off : on)}>
      <i aria-hidden="true" />{label}
    </button>
  );
}

/** Dropdown for longer lists. options: [{ value, label }] */
export function Pick({ label, value, onChange, options, disabled, automate }) {
  const id = useId();
  const { heard, onContextMenu } = useAutomation(automate, { label: label || automate?.key, options }, value);
  const Option = (o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>;
  const groups = [...new Set(options.map((o) => o.group))];
  return (
    <div className="fp-field" onContextMenu={onContextMenu}>
      {label && <label className="fp-label" htmlFor={id}>{label}</label>}
      <div className="fp-pick">
        <select id={id} aria-label={label} value={String(heard ?? '')} disabled={disabled}
          onChange={(e) => onChange?.(options.find((o) => String(o.value) === e.target.value)?.value)}>
          {groups.map((group) => {
            const own = options.filter((o) => o.group === group).map(Option);
            return group ? <optgroup key={group} label={group}>{own}</optgroup> : own;
          })}
        </select>
        <ChevronDown size={14} aria-hidden="true" />
      </div>
    </div>
  );
}

/** Knobs in a line on the plate. `label` prints a small heading, `end` pushes the group to the right edge. */
export function Group({ label, end, children }) {
  return (
    <section className={`fp-group ${end ? 'fp-group--end' : ''}`}>
      {label && <h3>{label}</h3>}
      <div className="fp-group__row">{children}</div>
    </section>
  );
}

/** Stacks small controls (segments, switches) beside knobs. */
export const Stack = ({ children }) => <div className="fp-stack">{children}</div>;
