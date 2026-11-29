import React, { useState, useCallback, useEffect } from 'react';
import { useLocale } from '@/store/useLocaleStore';
import './NotePropertiesPanel.css';

function pitchToString(midiPitch) {
    if (typeof midiPitch !== 'number') return '--';
    const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const octave = Math.floor(midiPitch / 12) - 1;
    const noteIndex = ((midiPitch % 12) + 12) % 12;
    return noteNames[noteIndex] + octave;
}

function pitchToMidi(pitch) {
    if (typeof pitch === 'number') return Math.max(0, Math.min(127, Math.round(pitch)));
    if (typeof pitch !== 'string') return 60;
    const noteNames = {
        'C': 0, 'C#': 1, 'D': 2, 'D#': 3, 'E': 4, 'F': 5,
        'F#': 6, 'G': 7, 'G#': 8, 'A': 9, 'A#': 10, 'B': 11
    };
    const match = pitch.match(/([A-G]#?)(-?\d+)/);
    if (!match) return 60;
    const noteName = match[1];
    const octave = parseInt(match[2], 10);
    return Math.max(0, Math.min(127, (octave + 1) * 12 + (noteNames[noteName] || 0)));
}

function SlideSection({ selectedNote, onPropertyChange, allNotes, t }) {
    const [enabled, setEnabled] = useState(false);
    const [duration, setDuration] = useState(1);
    const [targetPitch, setTargetPitch] = useState(60);

    const findNextNotePitch = useCallback(() => {
        if (!selectedNote || !allNotes || allNotes.length === 0) return null;
        const nextNote = allNotes
            .filter(n => n.id !== selectedNote.id && n.startTime > selectedNote.startTime)
            .sort((a, b) => a.startTime - b.startTime)[0];
        return nextNote ? pitchToMidi(nextNote.pitch) : null;
    }, [selectedNote, allNotes]);

    useEffect(() => {
        if (!selectedNote) return;
        const isEnabled = selectedNote.slideEnabled === true;
        const currentDuration = selectedNote.slideDuration ?? 1;
        const currentTargetPitch = selectedNote.slideTargetPitch;

        setEnabled(isEnabled);
        setDuration(currentDuration);

        if (currentTargetPitch !== undefined && currentTargetPitch !== null) {
            setTargetPitch(currentTargetPitch);
        } else if (isEnabled) {
            const nextPitch = findNextNotePitch();
            setTargetPitch(nextPitch !== null ? nextPitch : pitchToMidi(selectedNote.pitch));
        }
    }, [selectedNote, findNextNotePitch]);

    const handleToggle = useCallback((checked) => {
        setEnabled(checked);
        onPropertyChange?.('slideEnabled', checked);
        if (checked && !selectedNote?.slideTargetPitch) {
            const nextPitch = findNextNotePitch();
            const defaultPitch = nextPitch !== null ? nextPitch : pitchToMidi(selectedNote?.pitch || 60);
            setTargetPitch(defaultPitch);
            onPropertyChange?.('slideTargetPitch', defaultPitch);
        }
    }, [onPropertyChange, selectedNote, findNextNotePitch]);

    const handleDurationChange = useCallback((value) => {
        const newDuration = parseFloat(value);
        setDuration(newDuration);
        onPropertyChange?.('slideDuration', newDuration);
    }, [onPropertyChange]);

    const handleTargetPitchChange = useCallback((value) => {
        const newPitch = parseInt(value, 10);
        if (!isNaN(newPitch) && newPitch >= 0 && newPitch <= 127) {
            setTargetPitch(newPitch);
            onPropertyChange?.('slideTargetPitch', newPitch);
        }
    }, [onPropertyChange]);

    return (
        <div className="property-section property-section--slide">
            <label className="property-toggle-row">
                <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => handleToggle(e.target.checked)}
                    className="property-checkbox"
                />
                <span className="property-label">{t('pr.slideEnabled')}</span>
            </label>

            {enabled && (
                <div className="property-slide-fields">
                    <div className="property-control">
                        <label className="property-label-small">{t('pr.slideDuration')}</label>
                        <input
                            type="range"
                            min="0.25"
                            max="32"
                            step="0.25"
                            value={duration}
                            onChange={(e) => handleDurationChange(e.target.value)}
                            className="property-slider"
                        />
                        <span className="property-value">{duration.toFixed(2)}</span>
                    </div>

                    <div className="property-control">
                        <label className="property-label-small">{t('pr.slideTarget')}</label>
                        <input
                            type="number"
                            min="0"
                            max="127"
                            step="1"
                            value={targetPitch}
                            onChange={(e) => handleTargetPitchChange(e.target.value)}
                            className="property-input"
                        />
                        <span className="property-value">{pitchToString(targetPitch)}</span>
                    </div>
                </div>
            )}
        </div>
    );
}

function NotePropertiesPanel({
    selectedNote = null,
    onPropertyChange,
    collapsed = false,
    onToggleCollapse,
    allNotes = []
}) {
    const { t } = useLocale();
    const [localPan, setLocalPan] = useState(selectedNote?.pan || 0);
    const [localModWheel, setLocalModWheel] = useState(selectedNote?.modWheel ?? null);
    const [localAftertouch, setLocalAftertouch] = useState(selectedNote?.aftertouch ?? null);
    const [localReleaseVelocity, setLocalReleaseVelocity] = useState(selectedNote?.releaseVelocity ?? null);

    useEffect(() => {
        if (selectedNote) {
            setLocalPan(selectedNote.pan || 0);
            setLocalModWheel(selectedNote.modWheel ?? null);
            setLocalAftertouch(selectedNote.aftertouch ?? null);
            setLocalReleaseVelocity(selectedNote.releaseVelocity ?? null);
        }
    }, [selectedNote?.id, selectedNote?.pan, selectedNote?.modWheel, selectedNote?.aftertouch, selectedNote?.releaseVelocity]);

    const handlePanChange = useCallback((value) => {
        setLocalPan(value);
        onPropertyChange?.('pan', value);
    }, [onPropertyChange]);

    const handleModWheelChange = useCallback((value) => {
        setLocalModWheel(value);
        onPropertyChange?.('modWheel', value);
    }, [onPropertyChange]);

    const handleAftertouchChange = useCallback((value) => {
        setLocalAftertouch(value);
        onPropertyChange?.('aftertouch', value);
    }, [onPropertyChange]);

    const handleReleaseVelocityChange = useCallback((value) => {
        setLocalReleaseVelocity(value);
        onPropertyChange?.('releaseVelocity', value);
    }, [onPropertyChange]);

    if (!selectedNote) {
        return (
            <div className="note-properties-panel empty">
                <div className="note-properties-header" onClick={onToggleCollapse}>
                    <span>{t('pr.noteProps')}</span>
                    <span className="empty-inline">{t('pr.propsEmpty')}</span>
                </div>
            </div>
        );
    }

    const midiNum = pitchToMidi(selectedNote.pitch);
    const panLabel = Math.abs(localPan) < 0.02 ? 'C' : localPan < 0 ? `L${Math.round(Math.abs(localPan) * 100)}` : `R${Math.round(localPan * 100)}`;

    return (
        <div className={`note-properties-panel ${collapsed ? 'collapsed' : ''}`}>
            <div className="note-properties-header" onClick={onToggleCollapse}>
                <div className="note-properties-header__left">
                    <span>{t('pr.noteProps')}</span>
                    <span className="note-prop-pill">{pitchToString(midiNum)}</span>
                    <span className="note-prop-pill">Vel {selectedNote.velocity || 100}</span>
                </div>
                <span className="collapse-icon">{collapsed ? '▲' : '▼'}</span>
            </div>

            {!collapsed && (
                <div className="note-properties-content">
                    <div className="property-section">
                        <div className="property-label">{t('pr.pan')}</div>
                        <div className="property-control">
                            <input
                                type="range"
                                min="-1"
                                max="1"
                                step="0.01"
                                value={localPan}
                                onDoubleClick={() => handlePanChange(0)}
                                onChange={(e) => handlePanChange(parseFloat(e.target.value))}
                                className="property-slider"
                            />
                            <span className="property-value">{panLabel}</span>
                        </div>
                    </div>

                    <div className="property-section">
                        <div className="property-label">{t('pr.modWheel')}</div>
                        <div className="property-control">
                            <input
                                type="range"
                                min="0"
                                max="127"
                                step="1"
                                value={localModWheel ?? 0}
                                onChange={(e) => handleModWheelChange(parseInt(e.target.value, 10))}
                                className="property-slider"
                            />
                            <span className="property-value">{localModWheel ?? '--'}</span>
                        </div>
                    </div>

                    <div className="property-section">
                        <div className="property-label">{t('pr.aftertouch')}</div>
                        <div className="property-control">
                            <input
                                type="range"
                                min="0"
                                max="127"
                                step="1"
                                value={localAftertouch ?? 0}
                                onChange={(e) => handleAftertouchChange(parseInt(e.target.value, 10))}
                                className="property-slider"
                            />
                            <span className="property-value">{localAftertouch ?? '--'}</span>
                        </div>
                    </div>

                    <div className="property-section">
                        <div className="property-label">{t('pr.releaseVel')}</div>
                        <div className="property-control">
                            <input
                                type="range"
                                min="0"
                                max="127"
                                step="1"
                                value={localReleaseVelocity ?? 0}
                                onChange={(e) => handleReleaseVelocityChange(parseInt(e.target.value, 10))}
                                className="property-slider"
                            />
                            <span className="property-value">{localReleaseVelocity ?? '--'}</span>
                        </div>
                    </div>

                    <SlideSection
                        selectedNote={selectedNote}
                        onPropertyChange={onPropertyChange}
                        allNotes={allNotes}
                        t={t}
                    />
                </div>
            )}
        </div>
    );
}

export default React.memo(NotePropertiesPanel);
