import { RATE } from '../transient/listen.js';
import { excerpt, through } from '../delay/listen.js';

// Keep every other insert and the project automation on both paths. Bypassing
// a parallel return would add a second copy of the original to the reference.
export async function sampleRoom({ song, part, send }, at, from, settings, run, left) {
  const reference = send ? { ...settings, engine: 1, direct: 0, wet: 0 } : null;
  const bare = { ...song, plan: new Map([...song.plan].filter(([, lane]) => lane.target.effectId !== at[1])) };
  const dry = await excerpt(song, part, from);
  if (left()) return null;
  const wet = await excerpt(song, through(song, at, settings, false), from);
  if (left()) return null;
  const base = await excerpt(bare, through(bare, at, reference, true), from);
  if (left()) return null;
  const mix = at[0] === 'master' && song.tracks.master.insertEffects.at(-1)?.id === at[1]
    ? wet : await excerpt(song, through(song, at, settings, true), from);
  if (left()) return null;
  return run('room', { dry, wet, base, mix, rate: RATE, volume: song.tracks.master?.gain ?? 1 });
}
