import { describe, it, expect } from 'vitest';
import { ContinuousScheduler } from '@/lib/core/scheduling/ContinuousScheduler';

const transport = { ticksPerStep: 24, loop: false, bpm: 120, ppq: 96, currentTick: 0 };
const pattern = {
    id: 'p',
    data: { keys: [{ id: 'a', time: 0, pitch: 60, length: 1 }, { id: 'b', time: 1, pitch: 62, length: 1, isMuted: true }] }
};

/** A scheduler with only what computing notes needs. */
const scheduler = (extra) => Object.assign(Object.create(ContinuousScheduler.prototype), {
    transport, stats: {}, scheduledEvents: new Map(), _isVerbose: () => false, _continuousTickToAudioTime: (t) => t, ...extra
});

describe('muted notes stay silent', () => {
    it('in pattern mode', () => {
        const notes = scheduler()._computeNotesInWindow(pattern, 0, 1000);
        expect(notes.map((n) => n.noteId)).toEqual(['a']);
    });

    it('in song mode', () => {
        const played = [];
        scheduler({
            _getArrangementState: () => ({
                arrangementClips: [{ id: 'c', type: 'pattern', patternId: 'p', startTime: 0, duration: 4 }],
                arrangementTracks: [], patterns: { p: pattern }
            }),
            _generateEventId: (n) => n.noteId,
            _scheduleNote: (n) => played.push(n.noteId)
        })._fillSongScheduleWindow(0, 300);
        expect(played).toEqual(['c_a']);
    });
});
