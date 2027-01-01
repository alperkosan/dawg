import React, { useRef, useState } from 'react';

/** The name of a channel while it is written, in its own row. Enter or a click elsewhere keeps it, Escape does not. */
export function NameField({ name, label, onDone }) {
  const [text, setText] = useState(name);
  const done = useRef(false);
  const finish = (keep) => {
    if (done.current) return; // the field also loses the focus when it goes away
    done.current = true;
    const next = text.trim();
    onDone(keep && next && next !== name ? next : null);
  };
  const stay = (e) => e.stopPropagation(); // a click on the plate opens the instrument
  return (
    <input
      type="text"
      className="instrument-row__name-input"
      value={text}
      maxLength={60}
      aria-label={label}
      autoFocus
      autoComplete="off"
      spellCheck={false}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') finish(true);
        else if (e.key === 'Escape') finish(false);
      }}
      onClick={stay}
      onDoubleClick={stay}
      onContextMenu={stay}
    />
  );
}
