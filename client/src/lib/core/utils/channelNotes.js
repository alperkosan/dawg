import { toMidi } from '@/lib/audio/noteExpression';

/**
 * Tells instruments that prepare their notes which ones their channels play, in any pattern: [key, velocity].
 * Resolves when they are ready, or after `patience` milliseconds: they play without it too, at a higher price.
 */
export async function prepareNotes(instruments, patience = 0) {
  const waiting = [...instruments].filter(([, instrument]) => instrument?.prepare);
  if (!waiting.length) return;
  const { useArrangementStore } = await import('@/store/useArrangementStore');
  const patterns = Object.values(useArrangementStore.getState().patterns);
  const ready = Promise.all(waiting.map(([id, instrument]) => {
    const notes = patterns.flatMap((pattern) => pattern?.data?.[id] || []).filter((note) => !note.isMuted);
    const played = new Map(notes.map((note) => {
      const [key, velocity] = [toMidi(note.pitch ?? note.note), note.velocity || 1];
      return [`${key} ${velocity}`, [key, velocity > 1 ? velocity : Math.round(velocity * 127)]];
    }));
    return instrument.prepare([...played.values()].filter(([key]) => Number.isFinite(key)));
  }));
  await Promise.race([ready, new Promise((done) => { setTimeout(done, patience); })]);
}
