// Keep only elapsed time and duration. Never retain a large render buffer or context.
let lastRender = null;

export async function measureRendering(context) {
  const start = performance.now();
  const buffer = await context.startRendering();
  const elapsedMs = performance.now() - start;
  lastRender = Object.freeze({
    elapsedMs,
    speed: elapsedMs > 0 && buffer?.duration > 0 ? buffer.duration * 1000 / elapsedMs : null,
  });
  return buffer;
}

export function lastRenderTiming() {
  return lastRender;
}
