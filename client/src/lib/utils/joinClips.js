import { patternSteps } from '../automation/automationValues';
import { targetId } from '../automation/songAutomation';
import { joinCurves } from '../automation/joinCurves';
import { clippedSteps, noteStarts } from './clipNotes';
import { heardPattern, moveNote, placeOf, swingAt, swingOf, unswung } from '../audio/swing';

const end = c => c.startTime + c.duration;
const offset = c => c.sampleOffset || c.offset || 0;
const rate = c => c.playbackRate || 1;
const round = x => Math.round(x * 1e9) / 1e9;
const channel = c => c.mixerChannelId || c.channelId;

export const sourceAt = (clip, beat, tempo) =>
  offset(clip) + tempo.secondsBetween(clip.startTime, beat) * rate(clip);

function continuous(row, tempo, sampleRate) {
  const first = row[0];
  const tolerance = 0.5 / sampleRate;
  return first.assetId && row.every((c, i) => {
    if (!i) return true;
    const prev = row[i - 1];
    return c.assetId === first.assetId && rate(c) === rate(first) && channel(c) === channel(first)
      && (c.gain || 0) === (first.gain || 0) && Boolean(c.muted) === Boolean(first.muted)
      && !prev.fadeOut && !c.fadeIn
      && Math.abs(tempo.secondsBetween(end(prev), c.startTime)) <= tolerance
      && Math.abs(sourceAt(first, c.startTime, tempo) - offset(c)) <= tolerance;
  });
}

/** Cheap enough for the inspector. Only materialize the notes when the command runs. */
export function joinPlan({ arrangementClips, arrangementTracks, patterns }, ids, tempo, sampleRate) {
  const rows = new Map(), selected = new Set(ids);
  const locked = new Set(arrangementTracks.filter(t => t.locked).map(t => t.id));
  const groups = [], reasons = new Set();
  for (const c of arrangementClips) {
    if (locked.has(c.trackId)) continue;
    if (!rows.has(c.trackId)) rows.set(c.trackId, []);
    rows.get(c.trackId).push(c);
  }
  for (const clips of rows.values()) {
    const row = clips.filter(c => selected.has(c.id) && !c.locked).sort((a, b) => a.startTime - b.startTime);
    if (row.length < 2) continue;
    const first = row[0], stop = Math.max(...row.map(end));
    if (clips.some(c => (!selected.has(c.id) || c.locked) && c.startTime < stop && end(c) > first.startTime)) {
      reasons.add('blocked');
    } else if (row.some(c => c.type !== first.type)) {
      reasons.add('mixed');
    } else if (first.type === 'audio') {
      if (!continuous(row, tempo, sampleRate(first))) reasons.add('audio');
      else groups.push(row);
    } else if (first.type === 'automation') {
      if (row.some(c => !c.target || !c.points?.length || targetId(c.target) !== targetId(first.target))) reasons.add('target');
      else groups.push(row);
    } else if (first.type === 'pattern' && row.every(c => patterns[c.patternId]?.data)) {
      groups.push(row);
    } else reasons.add('missing');
  }
  if (!groups.length && !reasons.size) reasons.add('select');
  return { groups, reasons: [...reasons] };
}

/** The joined pattern has the swing of the first one. Its notes are written where they sound with it as they did before. */
function joinedNotes(row, patterns, muted, newId, instruments) {
  const data = Object.create(null), first = patterns[row[0].patternId], { grid } = swingOf(first);
  for (const clip of row) {
    const pattern = heardPattern(patterns[clip.patternId], instruments);
    const span = clip.duration * 4;
    const offset = clip.patternOffset || clip.offset || 0;
    for (const [instrument, notes] of Object.entries(pattern.data)) {
      if (!Array.isArray(notes)) continue;
      const player = instruments.find((x) => x.id === instrument);
      for (const note of notes) {
        if (!note) continue;
        const step = placeOf(note);
        for (const local of noteStarts(step, patternSteps(pattern), offset, span)) {
          const time = (clip.startTime - row[0].startTime) * 4 + local;
          const { written: _written, repeat: _repeat, ...kept } = structuredClone(note), copy = { ...kept, id: newId(), time };
          if ('startTime' in note) copy.startTime = time;
          if ('step' in note) copy.step = time;
          if (!muted && clip.muted) copy.isMuted = true;
          // Write the actual note-off. A later resize must be free to cross the old cut.
          copy.length = clippedSteps(note, span - local);
          if ('duration' in note) copy.duration = copy.length;
          if (copy.visualLength > copy.length) copy.visualLength = copy.length;
          const by = swingAt(first, player, note);
          (data[instrument] ??= []).push(by ? moveNote(copy, round(unswung(time, by, grid)), unswung(time + copy.length, by, grid)) : copy);
        }
      }
    }
  }
  for (const list of Object.values(data)) list.sort((a, b) => a.time - b.time);
  return data;
}

export function joinRow(row, patterns, newId, instruments = []) {
  const first = row[0];
  const clip = { ...first, duration: Math.max(...row.map(end)) - first.startTime, muted: row.every(c => c.muted) };
  if (clip.type === 'audio') {
    clip.fadeOut = row.at(-1).fadeOut || 0;
    clip.sampleOffset = offset(first);
  }
  if (clip.type === 'automation') {
    // Before the first active curve the knob belongs to the user. Do not write a value there.
    const active = clip.muted ? row : row.filter(c => !c.muted);
    clip.startTime = active[0].startTime;
    clip.duration = Math.max(...active.map(end)) - clip.startTime;
    clip.offset = 0;
    clip.points = joinCurves(active);
  }
  if (clip.type !== 'pattern') return { clip };
  Object.assign(clip, { patternOffset: 0, offset: 0, loopCount: 1, isUnique: true });
  return { clip, data: joinedNotes(row, patterns, clip.muted, newId, instruments), swing: patterns[row[0].patternId].settings?.swing };
}
