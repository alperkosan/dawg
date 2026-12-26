import { useEffect, useRef, useState } from 'react';
import { useMixerStore } from '@/store/useMixerStore';
import { useLocale } from '@/store/useLocaleStore';
import { EffectService } from '@/lib/services/EffectService';
import { connect, kinds } from './session';
import { Handles, Picture } from './Picture';
import { locationOf } from './capture';
import './result.css';

const range = values => Math.max(...values) - Math.min(...values);

function Sentence({ result, changed, send }) {
  const { t, locale } = useLocale();
  const num = value => Math.abs(value).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (!result) return null;
  const { a, kind, goal, peaks, drop, lift, level } = result;
  const hit = a.hits[goal.hit], parts = [];
  const from = range(a.main.map(v => v.peakDb)), to = range(a.main.map(v => peaks[v.index]));
  const spread = () => parts.push(t('pressure.range', { from: num(from), to: num(to) }));
  if (Math.abs(drop) >= 0.25 && (goal.drop >= 0.25 || !goal.lift)) {
    const key = kind === 'punch' && !goal.lift && Math.abs(peaks[goal.hit] - hit.peakDb) < 0.7 ? 'body' : drop > 0 ? 'lower' : 'higher';
    parts.push(t('pressure.' + key, { hit: t('pressure.' + hit.kind), db: num(drop), where: locationOf(result, goal.hit, t) }));
    if (a.main.length > 1 && (goal.lift < 0.25 || lift < 0.25)) {
      const same = a.main.every(v => v === hit || Math.abs(peaks[v.index] - v.peakDb) < 0.7);
      if (!same && Math.abs(from - to) >= 0.3) spread();
      else parts.push(t(same ? 'pressure.same' : 'pressure.together'));
    }
  }
  if (lift >= 0.25 && goal.lift > 0) {
    parts.push(t('pressure.filled', { db: num(lift) }));
    if (goal.drop < 0.25 && Math.abs(drop) < 1.2) parts.push(t('pressure.peaks'));
  }
  if (!parts.length && Math.abs(from - to) >= 0.3) spread();
  const text = parts.join(', ');
  const loudness = Math.abs(level) < 0.3 ? 'equal' : level > 0 ? 'louder' : 'quieter';
  return (
    <div className="pull-sentence" aria-live="polite">
      {changed && <button type="button" className="pull-action" onClick={() => send('keep')}>{t('pressure.again')}</button>}
      {(parts.length > 0 || loudness === 'equal') && <strong>{parts.length ? text[0].toLocaleUpperCase(locale) + text.slice(1) + '.' : t('pressure.unchanged')}</strong>}
      {t('pressure.' + loudness, { db: num(level) })}
    </div>
  );
}

function Variants({ result, cards, send }) {
  const { t } = useLocale();
  const down = useRef(false);
  const candidate = useRef();
  const at = e => document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-kind]')?.dataset.kind;
  const hover = kind => {
    if (candidate.current === kind) return;
    candidate.current = kind;
    if (kind) send?.('hover', result?.goal, kind);
    else send?.('cancel');
  };
  const keep = kind => {
    candidate.current = null;
    send?.('keep', result?.goal, kind);
  };
  return (
    <>
      <div className="pull-choices" role="radiogroup" aria-label={t('pressure.Character')}
        onPointerDown={e => {
          if (e.button || !at(e)) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          down.current = true;
          hover(at(e));
        }}
        onPointerMove={e => { if (down.current || e.pointerType === 'mouse') hover(at(e)); }}
        onPointerLeave={() => { if (!down.current) hover(null); }}
        onPointerCancel={() => { down.current = false; hover(null); }}
        onPointerUp={e => {
          if (!down.current) return;
          down.current = false;
          const kind = at(e);
          if (kind) keep(kind);
          else hover(null);
        }}
        onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) hover(null); }}>
        {kinds.map((kind, i) => {
          const selected = kind === (result?.kind || 'clean');
          return (
            <button type="button" role="radio" key={kind} data-kind={kind} tabIndex={selected ? 0 : -1}
              aria-checked={selected} onClick={e => { if (!e.detail) keep(kind); }}
              onKeyDown={e => {
                const dir = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
                if (!dir) return;
                e.preventDefault();
                const index = (i + dir + kinds.length) % kinds.length;
                e.currentTarget.parentElement.children[index].focus();
                hover(kinds[index]);
              }}>
              <Picture mini result={result} envelope={cards?.[kind] || null} />
              <b>{t('pressure.' + kind)}</b><small>{t('pressure.' + kind + 'Hint')}</small>
            </button>
          );
        })}
      </div>
      <div className="pull-hint">{t('pressure.hint')}</div>
    </>
  );
}

function Before({ send, before }) {
  const { t } = useLocale();
  const release = () => send?.('before', false);
  return (
    <button type="button" className="pull-action pull-before" aria-pressed={!!before}
      onPointerDown={e => {
        if (e.button) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        send?.('before', true);
      }}
      onLostPointerCapture={release} onPointerCancel={release} onPointerUp={release} onBlur={release}
      onKeyDown={e => {
        if (![' ', 'Enter'].includes(e.key)) return;
        e.preventDefault();
        if (!e.repeat) send?.('before', true);
      }}
      onKeyUp={e => { if ([' ', 'Enter'].includes(e.key)) release(); }}>
      {t('pressure.before')}<span>{t('pressure.hold')}</span>
    </button>
  );
}

export function Result({ plugin, children }) {
  const { t } = useLocale();
  const [detail, setDetail] = useState(false);
  const [state, update] = useState({});
  const { trackId, effect: { id }, effectNode, checkpoint, defaults } = plugin;
  useEffect(() => {
    const view = next => update(next);
    view.defaults = defaults;
    view.checkpoint = values => checkpoint({ ...defaults, ...values });
    let dispose, retry;
    const start = () => {
      dispose = connect(useMixerStore, trackId, id, effectNode || EffectService.getEffectNode(trackId, id), view);
      if (!dispose) update({ failed: true });
    };
    if (effectNode) start();
    else retry = setTimeout(start, 300);
    return () => { clearTimeout(retry); dispose?.(); };
  }, [trackId, id, effectNode, checkpoint, defaults]);
  const { send } = state;
  useEffect(() => {
    const release = () => { send?.('cancel'); send?.('before', false); };
    window.addEventListener('blur', release);
    return () => window.removeEventListener('blur', release);
  }, [send]);
  const p = {
    ...plugin,
    engine: t('pressure.name'),
    actions: state.failed ? null : (
      <>
        <Before {...state} />
        <button type="button" className="pull-action" aria-pressed={detail} onClick={() => {
          send?.('cancel');
          setDetail(!detail);
        }}>
          {t('pressure.detail')}
        </button>
      </>
    ),
  };
  if (state.preview) {
    p.v = { ...p.v, ...state.preview };
    p.bind = key => ({ ...plugin.bind(key), value: p.v[key] });
  }
  const screen = state.result ? <Handles {...state} /> :
    <div className="fp-screen pull-empty">{t('pressure.empty')}</div>;
  return (
    <div className="pressure">
      {children(p, state.failed ? null : screen, detail || state.failed ? null : (
        <div className="pull-deck">
          <Sentence {...state} />
          <Variants {...state} />
        </div>
      ), state.failed && t('pressure.failed'))}
    </div>
  );
}
