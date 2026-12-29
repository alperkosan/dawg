// An interval tree stored in start order. Each midpoint holds its subtree's
// latest end, so a long clip doesn't force scans through all intervening clips.
function markEnds(rows, lo, hi) {
    if (lo >= hi) return -Infinity;
    const mid = (lo + hi) >>> 1;
    const row = rows[mid];
    row.lastEnd = Math.max(row.end, markEnds(rows, lo, mid), markEnds(rows, mid + 1, hi));
    return row.lastEnd;
}

function collect(rows, lo, hi, from, to, hits) {
    if (lo >= hi || rows[lo].start >= to) return;
    const mid = (lo + hi) >>> 1;
    const row = rows[mid];
    if (row.lastEnd <= from) return;
    collect(rows, lo, mid, from, to, hits);
    if (row.start < to && row.end > from) hits.push(row);
    collect(rows, mid + 1, hi, from, to, hits);
}

/** Playable intervals in transport ticks. The project and its clips stay untouched. */
export class SongClipIndex {
    constructor(clips, ticksPerBeat) {
        this.ticksPerBeat = ticksPerBeat;
        this.rows = [];
        for (const clip of clips) {
            if (clip.type !== 'audio' && clip.type !== 'pattern' && (clip.type || !clip.patternId)) continue;
            const start = (clip.startTime || 0) * ticksPerBeat;
            const duration = (clip.duration || 4) * ticksPerBeat;
            const end = start + duration;
            if (Number.isFinite(start) && end > start) {
                this.rows.push({ clip, start, duration, end, order: this.rows.length });
            }
        }
        this.rows.sort((a, b) => a.start - b.start);
        markEnds(this.rows, 0, this.rows.length);
    }

    /** Query a continuous window, returning each clip once in original playback order. */
    overlapping(from, to, loopStart, loopLength) {
        const rows = this.rows;
        const hits = [];
        if (to <= from) return hits;
        if (!loopLength) {
            collect(rows, 0, rows.length, from, to, hits);
        } else {
            // Expand only the coarse lookup to absorb rounding at fractional
            // wrap boundaries. The final occurrence check is still half-open.
            const pad = 8 * Number.EPSILON * Math.max(1, Math.abs(from), Math.abs(to), Math.abs(loopStart), loopLength);
            const width = to - from + 2 * pad;
            const loopEnd = loopStart + loopLength;
            if (width >= loopLength) {
                collect(rows, 0, rows.length, loopStart, loopEnd, hits);
            } else {
                const local = loopStart + (((from - pad - loopStart) % loopLength + loopLength) % loopLength);
                collect(rows, 0, rows.length, local, Math.min(local + width, loopEnd), hits);
                if (local + width > loopEnd) {
                    collect(rows, 0, rows.length, loopStart, loopStart + (local + width - loopEnd), hits);
                }
            }
        }
        // A clip spanning both sides of a wrap already emits all its occurrences.
        hits.sort((a, b) => a.order - b.order);
        let count = 0;
        for (const hit of hits) {
            if (hits[count - 1] !== hit) hits[count++] = hit;
        }
        hits.length = count;
        return hits;
    }
}
