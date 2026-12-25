/** "What goes missing when somebody plays this on a phone?" Lets it be heard, and names the channels. */
import React, { useEffect, useRef, useState } from 'react';
import { Smartphone, Speaker, X } from 'lucide-react';
import { LossMeter } from './LossMeter';
import { useListenTexts } from './listenTexts';

const READ_MS = 80;
const TELL_MS = 600;
/** Seconds of music before anything is said about it. */
const ENOUGH_S = 3;
const MOST = 4;

export const ListenAsButtons = ({ speaker, onChoose }) => {
  const text = useListenTexts();
  return (
    <div className="mixer-2__segmented" role="group" aria-label={text.label}>
      {[['mono', <Speaker key="icon" size={11} />], ['phone', <Smartphone key="icon" size={11} />]].map(([name, icon]) => (
        <button
          key={name} type="button" title={text.hints[name]} aria-pressed={speaker === name}
          className={`mixer-2__seg-btn ${speaker === name ? 'is-active' : ''}`}
          onClick={() => onChoose(speaker === name ? 'normal' : name)}
        >
          {icon}
          <span>{text.names[name]}</span>
        </button>
      ))}
    </div>
  );
};

export const ListenAsBar = ({ speaker, tracks, onClose, onOpenChannel }) => {
  const text = useListenTexts();
  const [told, setTold] = useState(null); // { state: 'waiting' | 'listening' | 'known', lost }
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;

  useEffect(() => {
    const meter = new LossMeter(speaker);
    let toldAt = 0;
    setTold(null);
    const timer = setInterval(() => {
      const now = performance.now();
      meter.read(tracksRef.current.map((t) => t.id), now);
      if (now - toldAt < TELL_MS) return;
      toldAt = now;
      const state = meter.seconds >= ENOUGH_S ? 'known' : meter.seconds > 0 ? 'listening' : 'waiting';
      const lost = state === 'known' ? meter.lost().slice(0, MOST).map(({ id, loss }) => ({ id, loss: Math.round(loss) })) : [];
      setTold((was) => (JSON.stringify(was) === JSON.stringify({ state, lost }) ? was : { state, lost }));
    }, READ_MS);
    return () => { clearInterval(timer); meter.dispose(); };
  }, [speaker]);

  const lost = (told?.lost || []).map((l) => ({ ...l, track: tracks.find((t) => t.id === l.id) })).filter((l) => l.track);
  return (
    <div className="mixer-2__listen" role="status">
      <strong title={text.onlyYou}>{text.now[speaker]}</strong>
      {lost.length > 0 ? (
        <>
          <span>{text.lost}:</span>
          {lost.map(({ id, loss, track }) => (
            <button key={id} type="button" title={text.open(track.name)} onClick={() => onOpenChannel(id)}>
              <i style={{ backgroundColor: track.color }} />{track.name} <em>{`−${-loss} dB`}</em>
            </button>
          ))}
          <p title={text.advice[speaker]}>{text.advice[speaker]}</p>
        </>
      ) : <p>{told?.state === 'known' ? text.fine[speaker] : told?.state === 'listening' ? text.listening : text.waiting}</p>}
      <button type="button" className="mixer-2__listen-off" onClick={onClose} title={text.off} aria-label={text.off}><X size={13} /></button>
    </div>
  );
};
