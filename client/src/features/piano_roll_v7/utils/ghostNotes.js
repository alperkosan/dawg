import { noteNameToMidi } from '@/utils/noteUtils';
import { withRepeats } from '@/lib/audio/rowCycles';
import { shownLength } from './noteShape.js';

/** The keys a step sequencer hit is written on */
const STEP_PITCHES = new Set([60, 72]);

const pitchOf = ({ pitch }) => (typeof pitch === 'string' ? noteNameToMidi(pitch) : pitch);

/** '4n' is a quarter note: four steps */
const durationSteps = (duration) => {
    if (typeof duration === 'number') return duration;
    const part = /^(\d+)n/.exec(duration || '')?.[1];
    return part ? 16 / Number(part) : 1;
};

/** The heard notes of one channel, or none when its hits carry no pitch. */
function pitchedNotes(rawNotes) {
    if (!Array.isArray(rawNotes)) return [];
    const notes = rawNotes
        .filter(Boolean)
        .map((note) => ({
            startTime: note.startTime ?? note.time,
            pitch: pitchOf(note),
            length: note.length ?? durationSteps(note.duration),
            visualLength: note.visualLength ?? undefined,
            muted: Boolean(note.isMuted || note.muted)
        }))
        .filter((note) => Number.isFinite(note.startTime) && Number.isFinite(note.pitch));
    if (notes.every((note) => STEP_PITCHES.has(note.pitch))) return [];
    return notes.filter((note) => !note.muted);
}

/**
 * What the other instruments play in the same pattern. Left out: drum kits and sliced samples, whose keys
 * stand for sounds instead of pitches, step channels and muted channels. A solo hides nothing: whoever
 * listens to the bass alone still writes it to the chords.
 * @param {Object<string, object[]>} data - the notes of the pattern by instrument
 * @param {Set<string>} [mutedTracks] - muted mixer channels
 * @param {Object<string, string>} [trackColors] - mixer channel colours, the ones on the channel rack
 */
export function ghostChannels(data, instruments, currentId, mutedTracks, trackColors) {
    if (!data) return [];
    return instruments
        .filter((inst) => inst.id !== currentId && !inst.isMuted && !mutedTracks?.has(inst.mixerTrackId)
            && !inst.pads && !inst.slices?.length)
        .map((inst) => ({
            id: inst.id,
            color: trackColors?.[inst.mixerTrackId] || inst.color || null,
            notes: pitchedNotes(data[inst.id])
        }))
        .filter((channel) => channel.notes.length > 0);
}

/** Whether any part of the note is on screen. */
export function isInView(note, { visibleSteps, visibleKeys }, stepWidth) {
    const key = 127 - note.pitch;
    return key >= visibleKeys.startKey && key <= visibleKeys.endKey
        && note.startTime < visibleSteps.endStep
        && note.startTime + shownLength(note, stepWidth) > visibleSteps.startStep;
}

/** The repeats of a row that has a length of its own in this pattern, as far as the pattern goes. */
export function repeatsOf(pattern, instruments, current, trackColors) {
    const period = pattern?.settings?.cycles && withRepeats(pattern, instruments).period;
    if (!period || !current) return [];
    const notes = withRepeats(pattern, instruments).data[current.id]?.filter((note) => note?.repeat && !note.isMuted && (note.startTime ?? note.time) < period) || [];
    return notes.length ? [{
        id: `${current.id}:repeats`, color: trackColors?.[current.mixerTrackId] || current.color || null,
        notes: notes.map((note) => ({ startTime: note.startTime ?? note.time, pitch: pitchOf(note), length: note.length ?? durationSteps(note.duration), visualLength: note.visualLength ?? undefined }))
    }] : [];
}
