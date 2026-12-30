import { useEffect, useState } from 'react';

/** Pitches held on the computer keyboard for this instrument, the latest last. */
export function useTypedNotes(instrumentId) {
  const [held, setHeld] = useState([]);
  useEffect(() => {
    const on = ({ detail }) => { if (detail.instrumentId === instrumentId) setHeld((all) => all.includes(detail.pitch) ? all : [...all, detail.pitch]); };
    const off = ({ detail }) => detail.instrumentId === instrumentId && setHeld((all) => (all.includes(detail.pitch) ? all.filter((pitch) => pitch !== detail.pitch) : all));
    window.addEventListener('midi:keyboardNoteOn', on);
    window.addEventListener('midi:keyboardNoteOff', off);
    return () => {
      window.removeEventListener('midi:keyboardNoteOn', on);
      window.removeEventListener('midi:keyboardNoteOff', off);
      setHeld([]);
    };
  }, [instrumentId]);
  return held;
}
