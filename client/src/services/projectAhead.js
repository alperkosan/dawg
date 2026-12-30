/**
 * The project the studio is about to open is asked for while the user still stands at the door: the way in then
 * does not begin with waiting for the server. Asked for once, taken once.
 */
const FRESH_MS = 60_000;

let ahead = null; // { key, at, answer: Promise<{ id, response } | null> }

/** @param fetch resolves to { id, response }, or null when there is no project yet */
export function lookAhead(key, fetch) {
    if (ahead?.key === key && Date.now() - ahead.at < FRESH_MS) return;
    // What fails here is asked for again on the way in, and only then told
    ahead = { key, at: Date.now(), answer: fetch().catch(() => null) };
}

/** @returns {Promise<{ id, response } | null> | null} null when nothing fresh was asked for */
export function takeAhead(key) {
    const found = ahead?.key === key && Date.now() - ahead.at < FRESH_MS ? ahead.answer : null;
    ahead = null;
    return found;
}
