/**
 * "Why does my mix not sound like the song I like?" Says in words what differs most and what to do
 * about it. Every line can be heard: the same part of both songs, equally loud, only that region.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Music, Play, RefreshCw, SlidersHorizontal, Square } from 'lucide-react';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';
import { AudioContextService } from '@/lib/services/AudioContextService';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useMixerStore } from '@/store/useMixerStore';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { summarise } from './mixMeasure';
import { compareMix, differences, isSilent } from './mixCompare';
import { createReferencePlayer } from './referencePlayer';
import { PART, choosePart, isOutdated, loadReference, measureMine, removeReference, useReferenceStore } from './referenceStore';
import { useReferenceTexts } from './referenceTexts';
import PartStrip from './PartStrip';
import './ReferenceView.css';

const FILES = 'audio/*,.mp3,.wav,.flac,.m4a,.ogg,.aac';
const SETTLE_MS = 800;
const partOf = (it) => (it ? summarise(it.mix, it.from, Math.min(it.mix.duration, it.from + PART)) : null);

/** Whether the project was changed since it was measured. Looked up only once changes settle. */
function useOutdated(mine) {
  const [outdated, setOutdated] = useState(false);
  useEffect(() => {
    let timer = null;
    setOutdated(false);
    const look = () => { clearTimeout(timer); timer = setTimeout(() => setOutdated(Boolean(mine) && isOutdated(mine)), SETTLE_MS); };
    look();
    const stops = [useMixerStore, useInstrumentsStore, useArrangementStore].map((store) => store.subscribe(look));
    return () => { clearTimeout(timer); stops.forEach((stop) => stop()); };
  }, [mine]);
  return outdated;
}

/** One sound at a time: `now` is what plays, as `${side}:${id}`. */
function useListening(songs, parts) {
  const [now, setNow] = useState(null);
  const playerRef = useRef(null);
  const stop = useCallback(() => { playerRef.current?.stop(); setNow(null); }, []);

  const listen = async (side, finding = null) => {
    const key = `${side}:${finding?.id || ''}`;
    if (key === now) { stop(); return; }
    if (usePlaybackStore.getState().isPlaying) await usePlaybackStore.getState().togglePlayPause();
    const context = AudioContextService.getAudioContext();
    if (context.state !== 'running') await context.resume();
    playerRef.current ||= createReferencePlayer(context, AudioEngineGlobal.get()?.mixerService?.listening?.input);
    const song = songs[side];
    // Louder always seems better, so both play as loud as the quieter one, unless loudness is the question
    const level = finding?.id === 'loud' ? 0 : Math.min(songs.mine ? parts.mine.lufs : 0, songs.reference ? parts.reference.lufs : 0) - parts[side].lufs;
    playerRef.current.play({ buffer: song.buffer, from: song.from, to: Math.min(song.mix.duration, song.from + PART), level: Math.min(0, level), band: finding?.band });
    setNow(key);
  };

  useEffect(() => () => playerRef.current?.stop(), []);
  useEffect(() => usePlaybackStore.subscribe((state) => { if (state.isPlaying) stop(); }), [stop]);
  // What plays would no longer be what is shown
  useEffect(() => { stop(); }, [songs.mine?.mix, songs.mine?.from, songs.reference?.mix, songs.reference?.from, stop]);
  return { now, listen };
}

const ReferenceView = ({ onOpenMaster }) => {
  const text = useReferenceTexts();
  const { reference, mine, before, busy, error } = useReferenceStore();
  const [over, setOver] = useState(false);
  const inputRef = useRef(null);
  const outdated = useOutdated(mine);

  const minePart = useMemo(() => partOf(mine), [mine]);
  const referencePart = useMemo(() => partOf(reference), [reference]);
  const { now, listen } = useListening({ mine, reference }, { mine: minePart, reference: referencePart });

  // The comparison is what the user came for, so their own song is measured without asking
  useEffect(() => {
    const state = useReferenceStore.getState();
    if (reference && !state.busy && isOutdated(state.mine)) measureMine();
  }, [reference]);

  const silent = minePart && referencePart && (isSilent(minePart) || isSilent(referencePart));
  const result = useMemo(() => (minePart && referencePart ? compareMix(minePart, referencePart) : null), [minePart, referencePart]);
  const was = useMemo(() => (before && referencePart ? differences(partOf(before), referencePart) : null), [before, referencePart]);

  const pick = () => inputRef.current?.click();
  const take = (files) => { if (files?.[0]) loadReference(files[0]); };
  const drag = {
    onDragOver: (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); },
    onDrop: (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); e.stopPropagation(); setOver(false); take(e.dataTransfer.files); } },
  };

  const listenButton = (side, finding, title, label) => {
    const on = now === `${side}:${finding?.id || ''}`;
    return (
      <button type="button" className={`mix-ref__listen ${on ? 'is-on' : ''}`} aria-pressed={on} title={title} disabled={Boolean(busy)} onClick={() => listen(side, finding)}>
        {on ? <Square size={9} fill="currentColor" /> : <Play size={10} fill="currentColor" />}{label}
      </button>
    );
  };

  const song = (side, name, it, part, action) => (
    <div className="mix-ref__song">
      <div className="mix-ref__song-head">
        <strong title={name}>{name}</strong>
        <span>{text.whole(text.lufs(summarise(it.mix).lufs))}</span>
        {action}
        {listenButton(side, null, text.hearAll, text.listen)}
      </div>
      <PartStrip mix={it.mix} from={it.from} onChange={(from) => choosePart(side, from)} label={`${name}: ${text.part}`} hint={text.partHint} />
    </div>
  );

  const progress = (side) => busy?.side === side && (
    <div className="mix-ref__busy" role="status">
      <span>{side === 'mine' ? text.measuring : text.reading}</span>
      <i><b className={busy.share === null ? 'is-unknown' : ''} style={busy.share === null ? undefined : { transform: `scaleX(${busy.share})` }} /></i>
    </div>
  );

  const again = (
    <button type="button" className={`mix-ref__button ${outdated ? 'is-wanted' : ''}`} onClick={measureMine} disabled={Boolean(busy)}>
      <RefreshCw size={11} />{outdated ? `${text.outdated} · ${text.again}` : text.again}
    </button>
  );

  return (
    <section className={`mix-ref ${over ? 'is-over' : ''}`} aria-label={text.tab} {...drag}>
      <input ref={inputRef} type="file" accept={FILES} hidden onChange={(e) => { take(e.target.files); e.target.value = ''; }} />

      {!reference ? (
        <div className="mix-ref__empty">
          <Music size={22} strokeWidth={1.5} />
          <h3>{text.title}</h3>
          {busy ? progress(busy.side) : (
            <>
              <p>{text.drop}</p>
              <button type="button" className="mix-ref__button is-wanted" onClick={pick}>{text.choose}</button>
              <small>{text.stays}</small>
            </>
          )}
          {error && <p className="mix-ref__error" role="alert">{text.errors[error]}</p>}
        </div>
      ) : (
        <>
          <div className="mix-ref__songs">
            {busy?.side === 'mine' || !mine ? (
              <div className="mix-ref__song">
                <div className="mix-ref__song-head"><strong>{text.mine}</strong>{!busy && again}</div>
                {progress('mine') || <div className="mix-ref__strip" />}
              </div>
            ) : song('mine', text.mine, mine, minePart, again)}
            {busy?.side === 'reference' ? progress('reference') : song('reference', reference.name, reference, referencePart,
              <button type="button" className="mix-ref__button" onClick={() => { removeReference(); }} disabled={Boolean(busy)}>{text.other}</button>)}
          </div>

          {error && <p className="mix-ref__error" role="alert">{text.errors[error]}</p>}
          {silent && <p className="mix-ref__note">{text.noSound}</p>}
          {result && !silent && busy?.side !== 'mine' && (
            <div className={`mix-ref__result ${outdated ? 'is-old' : ''}`}>
              {result.findings.length === 0 && <p className="mix-ref__note">{text.allMatch}</p>}
              <ul>
                {result.findings.map((f) => (
                  <li key={f.id} className={f.weight >= 2 ? 'is-big' : ''}>
                    <span className="mix-ref__amount">{f.amount > 0 ? '+' : '−'}{text.db(f.amount)}</span>
                    <div className="mix-ref__words">
                      <strong>{text.say(f)}</strong>{' '}
                      {f.band && <em>{text.hz(f.band.from)} - {text.hz(f.band.to)}</em>}
                      {was && Math.abs(was[f.id] - f.amount) >= 0.5 && <em>{text.before(`${was[f.id] > 0 ? '+' : '−'}${text.db(was[f.id])}`)}</em>}
                      <p>{text.advise(f)}</p>
                    </div>
                    <div className="mix-ref__pair">
                      {['mine', 'reference'].map((side) => (
                        <React.Fragment key={side}>
                          {listenButton(side, f, f.id === 'loud' ? text.hearReal : f.band ? text.hearBand(text.hz(f.band.from), text.hz(f.band.to)) : text.hearAll,
                            side === 'mine' ? text.hearMine : text.hearReference)}
                        </React.Fragment>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
              <footer>
                {result.matches.length > 0 && <span><Check size={12} />{text.matches}: {result.matches.map((id) => text.names[id]).join(', ')}</span>}
                <button type="button" className="mix-ref__button" onClick={onOpenMaster}><SlidersHorizontal size={11} />{text.openMaster}</button>
              </footer>
            </div>
          )}
        </>
      )}
    </section>
  );
};

export default ReferenceView;
