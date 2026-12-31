import { InstrumentFactory } from '@/lib/audio/instruments/InstrumentFactory';
import { homeOf } from '@/lib/audio/instruments/layer/measure';
import { PHRASES, placed } from '@/lib/audio/instruments/layer/phrases';
import { effectRegistry } from '@/lib/audio/EffectRegistry';
import { speakers } from '@/lib/audio/speakers';

const SECONDS = 4.2;
const AHEAD = 0.15;

/** The recordings a few notes need; a whole piano would take seconds to arrive. */
export function recordingsFor(multiSamples, notes) {
  const keys = [...new Set(multiSamples.map((s) => s.midiNote))].sort((a, b) => a - b);
  const used = new Set(notes.map(({ n }) => keys.reduce((best, key) => (Math.abs(key - n) < Math.abs(best - n) ? key : best))));
  return multiSamples.filter((s) => used.has(s.midiNote));
}

/** Plays the start of the sound's own phrase on the real instrument, note by note as the studio would. */
export async function playLayered(ctx, { data, phrase, effects = [] }) {
  const home = data.back?.fit.home ?? homeOf(data.multiSamples);
  const notes = placed(PHRASES[phrase || (home < 48 ? 'bass' : 'slow')], home).notes.filter(({ t }) => t < SECONDS - 0.8);
  const instrument = await InstrumentFactory.createPreviewInstrument({ ...data, multiSamples: recordingsFor(data.multiSamples, notes) }, ctx, { notes: notes.map(({ n }) => n) });
  const out = ctx.createGain();
  out.gain.value = 0.9;
  const nodes = await Promise.all(effects.map(([type, settings]) => effectRegistry.createEffectNode(type, ctx, settings)));
  [instrument, ...nodes].reduce((from, to) => { from.connect(to); return to; }).connect(out);
  out.connect(speakers(ctx));

  const start = ctx.currentTime + 0.06;
  const events = notes.flatMap(({ t, d, n, v }) => [{ at: t, n, v }, { at: Math.min(t + d, SECONDS), n }]).sort((a, b) => a.at - b.at || (a.v || 0) - (b.v || 0));
  const run = () => {
    while (events.length && start + events[0].at < ctx.currentTime + AHEAD) {
      const { at, n, v } = events.shift();
      if (v) instrument.noteOn(n, v, start + at); else instrument.noteOff(n, start + at);
    }
  };
  run();
  const timer = setInterval(run, 30);
  let over = false;
  const stop = () => {
    if (over) return;
    over = true;
    clearInterval(timer);
    out.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
    setTimeout(() => {
      instrument.dispose();
      nodes.forEach((node) => node.disconnect());
      out.disconnect();
    }, 150);
  };
  setTimeout(stop, (SECONDS + 1.6) * 1000);
  return { stop, durationMs: SECONDS * 1000 };
}
