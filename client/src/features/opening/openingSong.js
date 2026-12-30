/**
 * The song that is being opened, as its arrangement: which clips it has, and how many of the sounds each track
 * needs are there. The screen between the entrance and the studio draws it while the sounds come in.
 */
import { getProjectBufferManager } from '@/lib/audio/ProjectBufferManager';

const urlsOf = (instrument) => [instrument?.url, ...(instrument?.multiSamples || []).map((sample) => sample?.url)].filter(Boolean);
export const assetKey = (assetId) => `asset:${assetId}`;

/** Rows of the arrangement; for a project that is one pattern, its instruments and their notes. */
export function songOf(project, title = null) {
    const instruments = new Map((project.instruments || []).filter(Boolean).map((x) => [x.id, x]));
    const patterns = new Map(Object.entries(project.patterns || {}).map(([key, x]) => [x?.id || key, x]));
    const { tracks = [], clips = [] } = project.arrangement || {};

    let rows = tracks.map((track) => ({ id: track.id, color: track.color, needs: new Set() }));
    const rowOf = new Map(rows.map((row, i) => [row.id, i]));
    let bars = [];
    for (const clip of clips) {
        const row = rowOf.get(clip.trackId);
        if (row === undefined || !(clip.duration > 0)) continue;
        bars.push({ row, start: clip.startTime || 0, length: clip.duration });
        if (clip.assetId) rows[row].needs.add(assetKey(clip.assetId));
        for (const [id, notes] of Object.entries(patterns.get(clip.patternId)?.data || {})) {
            if (notes?.length) urlsOf(instruments.get(id)).forEach((url) => rows[row].needs.add(url));
        }
    }

    const arranged = bars.length > 0;
    if (!arranged) {
        const pattern = patterns.get(project.active_pattern_id) || patterns.values().next().value;
        const played = Object.entries(pattern?.data || {}).filter(([, notes]) => notes?.length);
        rows = played.map(([id]) => ({ id, color: instruments.get(id)?.color, needs: new Set(urlsOf(instruments.get(id))) }));
        bars = played.flatMap(([, notes], row) => notes.map((note) => ({
            row, start: note.startTime ?? note.time ?? 0, length: Math.max(1, note.visualLength || note.length || 1),
        })));
    }

    const all = getProjectBufferManager().collectProjectSampleUrls(project);
    for (const asset of project.audio_assets || []) if (asset) all.add(assetKey(asset.assetId || asset.id));
    for (const clip of clips) if (clip.assetId) all.add(assetKey(clip.assetId));
    const end = bars.reduce((max, bar) => Math.max(max, bar.start + bar.length), 0);
    return { title, rows, bars, end, arranged, all, here: new Set(), since: performance.now() };
}

/** 0..1, of the whole song or of the sounds one row plays */
export const arrivedPart = (song, needs = song.all) => {
    if (!needs.size) return 1;
    let here = 0;
    for (const key of needs) if (song.here.has(key)) here++;
    return here / needs.size;
};

let current = null;
export const openingSong = {
    begin(project, title) { current = songOf(project, title); },
    /** The sound is in, or nobody waits for it any longer. */
    arrived(key) { current?.here.add(key); },
    get() { return current; },
    end() { current = null; },
};
