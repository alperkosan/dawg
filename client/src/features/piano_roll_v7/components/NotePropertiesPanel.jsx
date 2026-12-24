/** What one selected note does differently from its instrument. */
import React, { useRef } from 'react';
import { useLocale } from '@/store/useLocaleStore';
import { midiToNoteName, noteNameToMidi } from '@/utils/noteUtils';
import './NotePropertiesPanel.css';

const toMidi = (pitch) => (typeof pitch === 'string' ? noteNameToMidi(pitch) : pitch ?? 60);
const side = (pan) => (Math.abs(pan) < 0.005 ? 'C' : `${pan < 0 ? 'L' : 'R'}${Math.round(Math.abs(pan) * 100)}`);

/** Follows the hand while it moves and leaves one step for undo. Double click: as if never touched. */
function Setting({ label, name, note, onChange, min = 0, max = 127, step = 1, rest = 0, unset = null, format = String, resetHint }) {
  const before = useRef(undefined);
  const stored = note[name] ?? null;
  const done = () => {
    if (before.current === undefined) return;
    const from = before.current;
    before.current = undefined;
    if (from !== stored) onChange({ [name]: stored }, { [name]: from });
  };
  return (
    <label className="note-setting" title={resetHint}>
      <span className="note-setting__label">{label}</span>
      <input
        type="range" min={min} max={max} step={step} value={stored ?? rest}
        onChange={(e) => {
          if (before.current === undefined) before.current = stored;
          onChange({ [name]: Number(e.target.value) });
        }}
        onPointerUp={done} onKeyUp={done} onBlur={done}
        onDoubleClick={() => { before.current = undefined; onChange({ [name]: unset }, { [name]: stored }); }}
      />
      <output>{stored === null ? '–' : format(stored)}</output>
    </label>
  );
}

function nextPitch(note, notes) {
  const next = notes.filter((n) => n.startTime > note.startTime).sort((a, b) => a.startTime - b.startTime)[0];
  return toMidi((next || note).pitch);
}

function NotePropertiesPanel({ selectedNote: note = null, controls = {}, onChange, collapsed = false, onToggleCollapse, allNotes = [] }) {
  const { t } = useLocale();
  if (!note) {
    return (
      <div className="note-properties-panel">
        <div className="note-properties-header">
          <span>{t('pr.noteProps')}</span>
          <span className="note-properties-hint">{t('pr.propsEmpty')}</span>
        </div>
      </div>
    );
  }

  const target = note.slideTargetPitch ?? nextPitch(note, allNotes);
  const setting = { note, onChange, resetHint: t('pr.resetHint') };
  const toggleSlide = (on) => onChange(
    { slideEnabled: on, ...(on && { slideTargetPitch: target, slideDuration: note.slideDuration ?? 1 }) },
    { slideEnabled: note.slideEnabled ?? false, slideTargetPitch: note.slideTargetPitch ?? null, slideDuration: note.slideDuration ?? null }
  );

  return (
    <div className="note-properties-panel">
      <button type="button" className="note-properties-header" aria-expanded={!collapsed} onClick={onToggleCollapse}>
        <span>{t('pr.noteProps')}</span>
        <span className="note-properties-pill">{midiToNoteName(toMidi(note.pitch))}</span>
        <span className="note-properties-pill">{t('pr.velocity')} {note.velocity ?? 100}</span>
        <span className="note-properties-chevron" aria-hidden="true">{collapsed ? '▲' : '▼'}</span>
      </button>
      {!collapsed && (
        <div className="note-properties-content">
          <Setting key={`pan-${note.id}`} {...setting} name="pan" label={t('pr.pan')} min={-1} max={1} step={0.01} unset={0} format={side} />
          {controls.modWheel && <Setting key={`mod-${note.id}`} {...setting} name="modWheel" label={t(`pr.note.${controls.modWheel}`)} rest={controls.modWheel === 'filter' ? 64 : 0} />}
          {controls.aftertouch && <Setting key={`after-${note.id}`} {...setting} name="aftertouch" label={t(`pr.note.${controls.aftertouch}`)} />}
          <Setting key={`rel-${note.id}`} {...setting} name="releaseVelocity" label={t('pr.releaseVel')} />
          <div className="note-setting note-setting--slide">
            <label className="note-setting__check">
              <input type="checkbox" checked={note.slideEnabled === true} onChange={(e) => toggleSlide(e.target.checked)} />
              {t('pr.slideEnabled')}
            </label>
            {note.slideEnabled === true && (
              <>
                <label>
                  {t('pr.slideTarget')}
                  <select value={target} onChange={(e) => onChange({ slideTargetPitch: Number(e.target.value) }, { slideTargetPitch: note.slideTargetPitch ?? null })}>
                    {Array.from({ length: 128 }, (_, i) => 127 - i).map((midi) => <option key={midi} value={midi}>{midiToNoteName(midi)}</option>)}
                  </select>
                </label>
                <Setting key={`slide-${note.id}`} {...setting} name="slideDuration" label={t('pr.slideDuration')} min={0.25} max={16} step={0.25} rest={1} unset={1} />
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default React.memo(NotePropertiesPanel);
