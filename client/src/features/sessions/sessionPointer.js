// A follower may point at the music without taking over the shared view.
const listeners = new Set();
export function onSessionPointer(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function receivePointer(point) {
  listeners.forEach(listener => listener(point));
}
