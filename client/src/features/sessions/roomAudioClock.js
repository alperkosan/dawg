// DAWG uses four sixteenth-note steps per beat. Transport positions can be fractional.
const index = n => Number.isSafeInteger(n) && n >= 0;
const step = n => Number.isFinite(n) && n >= 0 && n <= 1e6;

export function validClock(p) {
  return !!p && index(p.epoch) && index(p.n) && index(p.seq)
    && ['pattern', 'song'].includes(p.mode) && ['playing', 'paused', 'stopped'].includes(p.state)
    && (p.outputDelayMs === undefined || (Number.isFinite(p.outputDelayMs) && p.outputDelayMs >= 0 && p.outputDelayMs <= 1000))
    && step(p.step) && Number.isFinite(p.bpm) && p.bpm >= 1 && p.bpm <= 999
    && (p.patternId === null || (typeof p.patternId === 'string' && p.patternId.length > 0 && p.patternId.length <= 160))
    && (p.loop === null || (step(p.loop?.start) && step(p.loop?.end) && p.loop.end - p.loop.start >= 1));
}

// Use the same tempo map as the local transport, including automation crossed in flight.
// Reduce time, rather than steps, modulo a loop whose tempo can change inside the loop.
export function projectedStep(packet, elapsedMs, tempoMap) {
  const { step, bpm, loop } = packet;
  if (packet.state !== 'playing') return step;
  const seconds = Math.max(0, elapsedMs) / 1000;
  if (tempoMap?.moves) {
    if (loop) {
      const over = seconds - tempoMap.secondsBetween(step / 4, loop.end / 4);
      if (over >= 0) {
        const period = tempoMap.secondsBetween(loop.start / 4, loop.end / 4);
        return tempoMap.beatAfter(loop.start / 4, over % period) * 4;
      }
    }
    return tempoMap.beatAfter(step / 4, seconds) * 4;
  }
  const position = step + seconds * bpm / 15;
  return loop && position >= loop.end
    ? loop.start + (position - loop.start) % (loop.end - loop.start)
    : position;
}

export function driftMs(local, target, { loop, bpm }, tempoMap) {
  const duration = (from, to) => tempoMap?.moves
    ? tempoMap.secondsBetween(from / 4, to / 4) * 1000
    : (to - from) * 15000 / bpm;
  const distance = Math.abs(duration(local, target));
  // Across a loop seam, step 31.98 and step 16.02 can be only a few ms apart.
  if (loop && Math.min(local, target) >= loop.start && Math.max(local, target) <= loop.end) {
    return Math.min(distance, duration(loop.start, loop.end) - distance);
  }
  return distance;
}

// The output clock maps a rendered frame to the instant it reaches the device.
// Reading both clocks together also covers the render buffer; adding baseLatency
// or outputLatency again would count some of that path twice.
export function outputDelayMs(controller, now = performance.now()) {
  const ctx = controller.audioEngine?.audioContext;
  if (ctx?.state !== 'running' || !ctx.getOutputTimestamp) return undefined;
  const stamp = ctx.getOutputTimestamp();
  const time = ctx.currentTime;
  if (!(stamp?.contextTime > 0) || !(stamp.performanceTime > 0)
      || stamp.contextTime > time || Math.abs(stamp.performanceTime - now) > 500) return undefined;
  // At start/seek the transport can still be holding the first step during
  // pre-roll. Its scheduled instant is then later than the current render tick.
  const t = controller.transport;
  const scheduled = controller.isPlaying && t?.getExactCurrentTick && t.tickToAudioTime
    ? t.tickToAudioTime(t.getExactCurrentTick(time)) : time;
  const ms = (Math.max(time, scheduled) - stamp.contextTime) * 1000 + stamp.performanceTime - now;
  return Number.isFinite(ms) && ms >= 0 && ms <= 1000 ? ms : undefined;
}
