import { useEffect, useState } from 'react';
import { Check, Loader2, Mic, Minus, Play, Plus, RotateCcw, Square, X } from 'lucide-react';
import { useLocale } from '@/store/useLocaleStore';
import ShortcutManager, { SHORTCUT_PRIORITY } from '@/lib/core/ShortcutManager';
import { nameOfNote } from './noteName';
import { keyName } from './draft';
import './Hum.css';

/** What is heard right now. It has its own clock, so that only this part is drawn again. */
function Listening({ hum }) {
  const { t } = useLocale();
  const [now, setNow] = useState({ count: 1, level: 0, note: null, time: 0 });
  useEffect(() => {
    const timer = setInterval(() => {
      const at = hum.clock();
      if (at === null) return;
      const beat = 60 / hum.timing.bpm, last = hum.trace().slice(-12).findLast(({ pitch }) => !Number.isNaN(pitch));
      setNow({
        count: at < 0 ? Math.min(4, Math.max(1, 5 - Math.ceil(-at / beat))) : 0,
        level: Math.max(0, Math.min(1, (hum.level() + 55) / 45)), time: at, note: last ? nameOfNote(last.pitch) : null,
      });
    }, 50);
    return () => clearInterval(timer);
  }, [hum]);
  return (
    <div className="hum-now" aria-live="off">
      {now.count
        ? <><b className="hum-count" key={now.count}>{now.count}</b><span>{t('pr.hum.ready')}</span></>
        : <><b className="hum-note">{now.note || '–'}</b><span>{t('pr.hum.singing')}</span></>}
      <meter min="0" max="1" value={now.level} aria-label={t('recording.level')} />
    </div>
  );
}

function PlayButton({ hum, what, children }) {
  const on = hum.playing === what;
  return (
    <button type="button" className={`hum-play ${on ? 'is-on' : ''}`} aria-pressed={on} disabled={!hum.kept.length}
      onClick={() => (on ? hum.stopPreview() : hum.preview(what))}>
      {on ? <Square size={11} fill="currentColor" /> : <Play size={12} fill="currentColor" />}{children}
    </button>
  );
}

function Draft({ hum, rollKey }) {
  const { t } = useLocale(), { wish, change, found } = hum;
  const sameKey = found && rollKey && found.root === rollKey.root && found.scaleType === rollKey.scaleType;
  return (
    <>
      <div className="hum-group" role="group" aria-label={t('pr.hum.listen')}>
        <PlayButton hum={hum} what="notes">{t('pr.hum.notes')}</PlayButton>
        <PlayButton hum={hum} what="voice">{t('pr.hum.voice')}</PlayButton>
        <PlayButton hum={hum} what="both">{t('pr.hum.both')}</PlayButton>
      </div>
      <label className="hum-detail" title={t('pr.hum.detailHint')}>
        <span>{t('pr.hum.fewer')}</span>
        <input type="range" min="0" max="1" step="0.125" value={wish.detail} aria-label={t('pr.hum.detail')}
          onChange={(e) => change({ detail: Number(e.target.value) })} onDoubleClick={() => change({ detail: 0.5 })} />
        <span>{t('pr.hum.more')}</span>
      </label>
      <label className="hum-pick"><span>{t('pr.hum.timing')}</span>
        <select value={wish.grid} onChange={(e) => change({ grid: Number(e.target.value) })}>
          <option value={0}>{t('pr.hum.free')}</option>
          <option value={1}>1/16</option>
          <option value={2}>1/8</option>
          <option value={4}>1/4</option>
          <option value={4 / 3}>1/8T</option>
        </select>
      </label>
      <label className="hum-pick"><span>{t('pr.hum.key')}</span>
        <select value={wish.key} onChange={(e) => change({ key: e.target.value })}>
          <option value="off">{t('pr.hum.free')}</option>
          {found && <option value="found">{keyName(found)} · {t('pr.hum.heard')}</option>}
          {rollKey && !sameKey && <option value="roll">{keyName(rollKey)} · {t('pr.hum.ofRoll')}</option>}
        </select>
      </label>
      <div className="hum-pick" role="group" aria-label={t('pr.hum.octave')}><span>{t('pr.hum.octave')}</span>
        <button type="button" aria-label={t('pr.hum.octaveDown')} title={t('pr.hum.octaveDown')} disabled={wish.octave <= -4} onClick={() => change({ octave: wish.octave - 1 })}><Minus size={13} /></button>
        <output>{wish.octave > 0 ? `+${wish.octave}` : wish.octave}</output>
        <button type="button" aria-label={t('pr.hum.octaveUp')} title={t('pr.hum.octaveUp')} disabled={wish.octave >= 4} onClick={() => change({ octave: wish.octave + 1 })}><Plus size={13} /></button>
      </div>
    </>
  );
}

/** From the voice to notes: one row between the map and the grid, only there while it is used. */
export function HumStrip({ hum, rollKey, hasBeat, patternEnd = Infinity }) {
  const { t } = useLocale();
  const { phase, problem } = hum;

  useEffect(() => {
    ShortcutManager.registerContext('PIANO_ROLL_HUM', SHORTCUT_PRIORITY.SYSTEM, {
      onKeyDown(e) {
        if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return false;
        const act = {
          ready: { Enter: hum.sing, Space: hum.sing, Escape: hum.close },
          starting: { Escape: hum.again },
          singing: { Enter: hum.finish, Space: hum.finish, Escape: hum.again },
          // Escape only stops what sounds: a good take is not lost to one key
          draft: { Enter: hum.take, Space: () => (hum.playing ? hum.stopPreview() : hum.preview('notes')), Escape: hum.stopPreview },
        }[phase]?.[e.code === 'NumpadEnter' ? 'Enter' : e.code];
        if (!act) return false;
        e.preventDefault();
        act();
        return true;
      },
    });
    return () => ShortcutManager.unregisterContext('PIANO_ROLL_HUM');
  }, [hum, phase]);

  const bars = Math.ceil(Math.max(0, ...hum.kept.map((n) => n.startTime + n.length)) / 16 - 0.001);
  const hints = hum.notes.some((n) => n.odd && !n.out) ? 'pr.hum.oddHint' : 'pr.hum.draftHint';
  return (
    <section className={`prv7-hum is-${phase}`} aria-label={t('pr.hum.title')}>
      {phase === 'ready' && <>
        <button type="button" className="hum-sing" onClick={hum.sing}><Mic size={15} />{t(problem ? 'pr.hum.retry' : 'pr.hum.sing')}</button>
        {problem ? <p role="alert">{t(`pr.hum.error.${problem}`)}</p> : <p>{t('pr.hum.how')}</p>}
        {hasBeat && <label className="hum-check" title={t('pr.hum.beatHint')}>
          <input type="checkbox" checked={hum.beat} onChange={(e) => hum.setBeat(e.target.checked)} />{t('pr.hum.beat')}
        </label>}
      </>}
      {(phase === 'starting' || phase === 'listening') && <p className="hum-wait" role="status"><Loader2 size={15} />{t(`pr.hum.${phase}`)}</p>}
      {phase === 'singing' && <>
        <button type="button" className="hum-sing is-on" onClick={hum.finish}><Square size={12} fill="currentColor" />{t('pr.hum.stop')}</button>
        <Listening hum={hum} />
      </>}
      {phase === 'draft' && <>
        <Draft hum={hum} rollKey={rollKey} />
        <p className="hum-hint">{t(hints)}{bars * 16 > patternEnd && ` ${t('pr.hum.longer', { bars })}`}</p>
        <div className="hum-end">
          <button type="button" className="hum-again" onClick={hum.again}><RotateCcw size={13} />{t('pr.hum.again')}</button>
          <button type="button" className="hum-take" disabled={!hum.kept.length} onClick={hum.take}><Check size={14} />{t('pr.hum.take', { count: hum.kept.length })}</button>
        </div>
      </>}
      <button type="button" className="hum-close" aria-label={t(phase === 'draft' ? 'pr.hum.discard' : 'recording.close')}
        title={t(phase === 'draft' ? 'pr.hum.discard' : 'recording.close')} onClick={hum.close}><X size={15} /></button>
    </section>
  );
}
