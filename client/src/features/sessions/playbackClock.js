// Calibrate the two machines independently. Epoch time from performance.now()
// keeps a local wall-clock change from jumping the playhead during a take.
export function playbackClock(now = () => performance.timeOrigin + performance.now()) {
  let offset = 0;
  let best = Infinity;
  return {
    now,
    observe(sent, serverTime) {
      if (!Number.isFinite(serverTime)) return;
      const received = now();
      const rtt = received - sent;
      if (rtt < 0 || rtt > best) return;
      offset = serverTime - (sent + received) / 2;
      best = rtt;
    },
    at: time => best === Infinity ? undefined : Math.round(time + offset),
    age: at => best === Infinity ? 0 : Math.max(0, now() + offset - at),
  };
}
