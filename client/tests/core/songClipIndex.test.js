import { describe, expect, it, vi } from 'vitest';
import { SongClipIndex } from '@/lib/core/scheduling/SongClipIndex';
import { ContinuousScheduler } from '@/lib/core/scheduling/ContinuousScheduler';

const clip = (id, startTime, duration, overrides) =>
    ({ id, startTime, duration, type: 'pattern', patternId: 'p', ...overrides });

function studio(arrangementClips, transport = {}) {
    const notes = [];
    const audio = [];
    const state = {
        patterns: { p: { id: 'p', length: 4, data: { keys: [
            { time: 0, id: 'a', pitch: 60 }, { time: 2, id: 'b', pitch: 62 }
        ] } } },
        arrangementClips, arrangementTracks: []
    };
    const scheduler = Object.assign(Object.create(ContinuousScheduler.prototype), {
        _getArrangementState: () => state, _getPlaybackMode: () => 'song',
        transport: { ticksPerStep: 24, bpm: 120, loop: false, ...transport },
        audioContext: { currentTime: 0 },
        _continuousTickToAudioTime: tick => tick / 192,
        _clipTime: (_, time) => time,
        dirtyPatterns: new Set(), scheduledEvents: new Map(),
        audioClipScheduler: { scheduleAudioClipAtTime: (c, ...args) => { audio.push([c.id, ...args]); return {}; } },
        _scheduleNote: note => notes.push([note.noteId, note.tick])
    });
    return { scheduler, state, notes, audio };
}

describe('song clip index', () => {
    it('matches a full scan on unsorted, nested and touching intervals', () => {
        const clips = Array.from({ length: 200 }, (_, i) => clip(i, (i * 101 % 233) / 8, (i % 7 + 1) / 4));
        clips.splice(40, 0, clip(201, 0, 60));
        const index = new SongClipIndex(clips, 96);
        for (let start = 0; start < 32 * 96; start += 12) {
            const end = start + 24;
            expect(index.overlapping(start, end).map(row => row.clip.id)).toEqual(
                clips.filter(c => c.startTime * 96 < end && (c.startTime + c.duration) * 96 > start).map(c => c.id)
            );
        }
    });

    it('wraps a nonzero loop, preserving order and emitting each occurrence only once', () => {
        const { scheduler, notes } = studio([
            clip('late', 2.5, 1), clip('full', 0, 8), clip('early', 1, 0.5), clip('outside', 3, 1)
        ], { loop: true, loopStartTick: 96, loopEndTick: 288 });
        scheduler._fillSongScheduleWindow(240, 336);
        expect(notes).toEqual([['late_a', 240], ['full_a', 288], ['full_b', 240], ['early_a', 288]]);
        notes.length = 0;
        scheduler._fillSongScheduleWindow(288, 288 + 2 * 192 + 1);
        expect(notes.filter(([id]) => id === 'early_a')).toEqual([['early_a', 288], ['early_a', 480], ['early_a', 672]]);
        expect(notes.some(([id]) => id.startsWith('outside'))).toBe(false);
    });

    it('keeps the exact fractional start at a late loop epoch', () => {
        const start = 1.1 * 96;
        const { scheduler, notes } = studio([clip('fraction', 1.1, 0.125)], {
            loop: true, loopStartTick: start, loopEndTick: start + 153.6
        });
        const from = start + 1721 * (scheduler.transport.loopEndTick - start);
        scheduler._fillSongScheduleWindow(from, from + 1);
        expect(notes).toEqual([['fraction_a', from]]);
    });

    it('seeks into audio with a source offset, rate and tempo map, then restarts on wrap', () => {
        const { scheduler, audio } = studio([
            clip('recording', 0, 8, { type: 'audio', sampleOffset: 0.25, playbackRate: 2 })
        ], { loop: true, loopStartTick: 96, loopEndTick: 288,
            tempoMap: { secondsBetween: (a, b) => (b * b - a * a) / 4 } });
        scheduler._fillSongScheduleWindow(240, 320, true);
        expect(audio).toEqual([['recording', 1.25, 3.375, 0.6875], ['recording', 1.5, 0.75, 2]]);
        scheduler._playingClips = new Set(['recording']);
        scheduler._fillSongScheduleWindow(320, 350, true);
        expect(audio).toHaveLength(2);
    });

    it('refreshes moves, mute/solo and explicit edits while playing, also for automation', () => {
        const { scheduler, state, notes } = studio([
            clip('split', 0, 1, { trackId: 't', patternOffset: 2 }),
            clip('other', 0, 1, { trackId: 'u' })
        ]);
        const fill = () => {
            scheduler._automationPlan();
            scheduler._fillSongScheduleWindow(0, 1);
            return notes.splice(0);
        };
        state.arrangementTracks = [{ id: 't', solo: true }, { id: 'u' }];
        expect(fill()).toEqual([['split_b', 0]]);
        expect(scheduler._plan.heard.map(c => c.id)).toEqual(['split']);
        state.arrangementTracks = [{ id: 't', muted: true }, { id: 'u' }];
        expect(fill()).toEqual([['other_a', 0]]);
        state.arrangementClips = state.arrangementClips.map(c => ({ ...c, startTime: 1 }));
        expect(fill()).toEqual([]);
        state.arrangementClips[1].startTime = 0;
        scheduler.markDirty('__song__');
        expect(fill()).toEqual([['other_a', 0]]);
        state.arrangementClips = state.arrangementClips.map(c => ({ ...c, muted: true }));
        expect(fill()).toEqual([]);
    });

    it('skips distant patterns and reuses the index across windows and note edits', () => {
        const { scheduler, state, notes } = studio([
            ...Array.from({ length: 4000 }, (_, i) => clip(i, i * 4, 4, { patternId: 'far' })),
            clip('here', 16000, 4)
        ]);
        const read = vi.fn(() => state.patterns.p.data);
        state.patterns.far = { get data() { return read(); } };
        scheduler._fillSongScheduleWindow(16000 * 96, 16000 * 96 + 10);
        const index = scheduler._clipPlan.index;
        state.patterns.p.data.keys[1].time = 1;
        scheduler.markDirty('p');
        scheduler._fillSongScheduleWindow(16000 * 96 + 10, 16000 * 96 + 26);
        expect(scheduler._clipPlan.index).toBe(index);
        expect(read).not.toHaveBeenCalled();
        expect(notes).toEqual([['here_a', 16000 * 96], ['here_b', 16000 * 96 + 24]]);
        scheduler.transport.ticksPerStep = 12;
        scheduler._fillSongScheduleWindow(16000 * 48, 16000 * 48 + 1);
        expect(notes.at(-1)).toEqual(['here_a', 16000 * 48]);
    });

    it('reports the actual handoffs from the playback service', () => {
        const { scheduler } = studio([]);
        scheduler.schedulerService = { stats: { eventsExecuted: 23 } };
        expect(scheduler.getStats().eventsExecuted).toBe(23);
    });
});
