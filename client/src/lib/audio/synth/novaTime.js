/**
 * Adding transport time and subtracting latency can put an attack just
 * above its intended frame. In Chromium a buffer can then start one sample
 * before the oscillator and gain automation. Only correct roundoff near
 * integer frames, preserving deliberate fractional timing.
 */
export function novaStartTime(seconds, sampleRate) {
    const frames = seconds * sampleRate;
    const frame = Math.round(frames);
    if (Math.abs(frames - frame) > 8 * Number.EPSILON * frames) return seconds;

    // A frame converted back to seconds can itself round above the boundary.
    const time = frame / sampleRate;
    return time * sampleRate > frame ? time - time * Number.EPSILON : time;
}
