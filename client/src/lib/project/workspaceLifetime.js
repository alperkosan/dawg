// Even re-opening the same project starts a new lifetime. Async writes from the
// old one must not target the new stores, where track IDs can be identical.
let lifetime = new AbortController();
export const workspaceSignal = () => lifetime.signal;
export function replaceWorkspace() {
    const previous = lifetime;
    lifetime = new AbortController();
    previous.abort();
}
