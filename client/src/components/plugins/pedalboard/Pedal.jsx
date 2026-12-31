/** One pedal, the amp among them, as it stands on the board, and as a small one on the shelf. */
import React from 'react';
import { X } from 'lucide-react';
import { PEDALS } from '@/lib/audio/effects/pedalboard/pedals';
import { useLocale } from '@/store/useLocaleStore';
import { U } from '../kit';
import { useAutomation, useValueDrag } from '../kit/useControl';
import { toPos } from '../kit/units';
import { ART } from './art';

const list = (labels, from = 0) => labels.map((label, i) => ({ value: i + from, label }));
const VOICES = list(['Clean', 'Crunch', 'Lead']);
const CABS = [...list(['1x12', '2x12', '4x12'], 1), { value: 0, label: 'No cab' }];
const CONES = [0, 1, 2, 4];
const NOTES = { trem: list(['1/4', '1/8', '1/8T', '1/16']), delay: list(['1/4', '1/8D', '1/8', '1/16', 'Slap']) };
const UNITS = { Level: U.db, Rate: U.hz };

/** A knob with its name under it; while it is turned the name gives way to the value. A list is a knob that clicks. */
export function Knob({ label, bound, min, max, unit = U.pct, curve, options, size = 42 }) {
  const { value, defaultValue, onChange, automate } = bound;
  const { ref, handlers, active } = useValueDrag({ value, min, max, curve, step: options ? 1 : undefined, defaultValue, onChange, travel: options ? 110 : 180 });
  const { heard, onContextMenu } = useAutomation(automate, options ? { label, options } : { label, min, max, curve, unit }, value);
  const now = active ? value : heard, shown = options ? options[Math.round(now - min)]?.label : unit.show(now);
  return (
    <div className="pb-knob" data-active={active || undefined} onContextMenu={onContextMenu} style={{ '--turn': `${-138 + 276 * toPos(now, min, max, curve)}deg`, '--size': `${size}px` }}>
      <div ref={ref} className="pb-knob__cap" role="slider" tabIndex={0} aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={now} aria-valuetext={shown} {...handlers}><i /></div>
      <span className="pb-knob__name">{options ? shown : label}</span>
      <span className="pb-knob__value">{shown}</span>
    </div>
  );
}

const knobOf = (p, kind, [name, , min, max], size) => (
  <Knob key={name} label={name} bound={p.bind(`${kind}${name}`)} min={min} max={max} unit={UNITS[name]} curve={name === 'Rate' ? 'log' : undefined} options={name === 'Note' ? NOTES[kind] : undefined} size={size} />
);

/** The plate under the foot: it tilts with the pedal, and by itself where the strike moves it. */
function Treadle({ bound }) {
  const { ref, handlers, active } = useValueDrag({ ...bound, min: 0, max: 1, travel: 130 });
  const { heard, onContextMenu } = useAutomation(bound.automate, { label: 'Pedal', min: 0, max: 1, unit: U.pct }, bound.value);
  const now = active ? bound.value : heard;
  return (
    <div className="pb-treadle" data-active={active || undefined} style={{ '--pos': now }} onContextMenu={onContextMenu}>
      <div ref={ref} role="slider" tabIndex={0} aria-label="Pedal" aria-orientation="vertical" aria-valuemin={0} aria-valuemax={1} aria-valuenow={now} aria-valuetext={U.pct.show(now)} {...handlers}>
        <b>Wah</b>
      </div>
    </div>
  );
}

/** One of a few, as keys on a panel. */
function Keys({ label, options, bound, children }) {
  const { heard, onContextMenu } = useAutomation(bound.automate, { label, options }, bound.value);
  return (
    <div className="pb-keys" role="radiogroup" aria-label={label} onContextMenu={onContextMenu}>
      {options.map((o) => <button key={o.value} type="button" role="radio" aria-checked={Math.round(heard) === o.value} aria-label={o.label} title={o.label} onClick={() => bound.onChange(o.value)}>{children ? children(o) : o.label}</button>)}
    </div>
  );
}

const Cones = ({ count }) => <span className="pb-cab" data-count={count}>{Array.from({ length: count }, (_, i) => <i key={i} />)}</span>;

function Amp({ p }) {
  const cab = Math.round(p.v.ampCab);
  return (
    <>
      <div className="pb-panel">
        <div className="pb-knobs">{PEDALS.amp.knobs.filter(([name]) => name !== 'Voice' && name !== 'Cab').map((knob) => knobOf(p, 'amp', knob, 38))}</div>
        <Keys label="Voice" options={VOICES} bound={p.bind('ampVoice')} />
      </div>
      <div className="pb-grille">
        <Cones count={CONES[cab]} />
        <div className="pb-cabs"><Keys label="Speaker" options={CABS} bound={p.bind('ampCab')}>{(o) => (o.value ? <Cones count={CONES[o.value]} /> : <X size={12} aria-hidden="true" />)}</Keys></div>
      </div>
    </>
  );
}

export function Pedal({ p, kind, place, shift, held, box, onGrab, onKeyMove, onRemove }) {
  const { t } = useLocale();
  const { name, paint, dark, knobs } = PEDALS[kind];
  const bound = p.bind(`${kind}On`), { heard, onContextMenu } = useAutomation(bound.automate, { label: name, options: [{ value: 0, label: 'Off' }, { value: 1, label: 'On' }] }, bound.value);
  const on = heard >= 0.5;
  const step = { type: 'button', 'aria-pressed': on, 'aria-label': `${name}: ${t('pedal.press')}`, title: t('pedal.press'), onContextMenu, onClick: () => bound.onChange(on ? 0 : 1) };
  return (
    <section
      ref={box} className={`pb-pedal pb-pedal--${kind}`} data-kind={kind} data-off={!on || undefined} data-held={held || undefined} aria-label={name}
      style={{ '--paint': paint, '--print': dark ? '#F0E6D0' : '#1D1712', transform: shift ? `translateX(${shift}px)` : undefined }}
      onPointerDown={(e) => { if (!e.target.closest('button:not(.pb-name), [role=slider]')) onGrab(e); }}
    >
      <button type="button" className="pb-away" title={t('pedal.remove')} aria-label={`${name}: ${t('pedal.remove')}`} onClick={onRemove}><X size={12} strokeWidth={3} /></button>
      {kind === 'amp' ? <Amp p={p} /> : kind === 'wah' ? <><Treadle bound={p.bind('wahPos')} /><div className="pb-knobs">{knobOf(p, 'wah', knobs[1], 34)}</div></> : (
        <>
          <div className="pb-knobs" data-count={knobs.length}>{knobs.map((knob) => knobOf(p, kind, knob, knobs.length === 1 ? 54 : knobs.length === 2 ? 48 : 38))}</div>
          <svg className="pb-art" viewBox="0 0 120 56" fill="currentColor" aria-hidden="true">{ART[kind]}</svg>
        </>
      )}
      <button
        type="button" className="pb-name" title={t('pedal.move')} aria-label={`${name}, ${place}. ${t('pedal.move')}`}
        onKeyDown={(e) => {
          const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
          if (by) { e.preventDefault(); e.stopPropagation(); onKeyMove(by); }
        }}
      >{name}</button>
      <i className="pb-lamp" />
      <button {...step} className="pb-switch"><b /></button>
    </section>
  );
}

/** On the shelf: the same box, too small to turn a knob on. */
export function Small({ kind, onClick }) {
  const { t } = useLocale();
  const { name, paint, dark, knobs } = PEDALS[kind];
  return (
    <button type="button" className="pb-small" title={t('pedal.add')} aria-label={`${name}: ${t('pedal.add')}`} onClick={onClick}>
      <span className="pb-small__box" data-kind={kind} style={{ '--paint': paint, '--print': dark ? '#F0E6D0' : '#1D1712' }}>
        <span>{knobs.slice(0, kind === 'amp' ? 5 : 3).map(([k]) => <i key={k} />)}</span>
        {ART[kind] && <svg viewBox="0 0 120 56" fill="currentColor" aria-hidden="true">{ART[kind]}</svg>}
        <b />
      </span>
      {name}
    </button>
  );
}
