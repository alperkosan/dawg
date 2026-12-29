import { createHash } from 'node:crypto';

// A Vercel project can have multiple Neon integrations, including stale
// unpooled URLs. Use the endpoint selected by the writer, without PgBouncer.
export function studioListenerUrl(writer: string, direct?: string) {
  const url = new URL(writer.trim());
  if (url.hostname.endsWith('.neon.tech')) {
    url.hostname = url.hostname.replace(/-pooler\./, '.');
    return url.href;
  }
  return direct?.trim() || writer.trim();
}

// An endpoint names one long-lived room process. Never choose a destination
// from request headers, cookies or client input.
export function studioGateways(raw = process.env.STUDIO_WS_URLS ?? '') {
  const urls = new Set<string>();
  for (const endpoint of raw.split(',').map(value => value.trim()).filter(Boolean)) {
    let url: URL;
    try { url = new URL(endpoint); }
    catch { throw new Error('Invalid STUDIO_WS_URLS endpoint'); }
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'wss:' && !(loopback && url.protocol === 'ws:')) ||
        url.username || url.password || url.search || url.hash || url.pathname !== '/ws/studio') {
      throw new Error('Expected a secure STUDIO_WS_URLS endpoint ending in /ws/studio');
    }
    urls.add(url.href);
  }
  return [...urls].sort();
}

// Rendezvous hashing keeps peers together even if the environment variable
// is in a different order. Adding one endpoint moves only rooms it wins.
export function gatewayForRoom(room: string, urls: string[]): string | undefined {
  if (urls.length < 2) return urls[0];
  let chosen: string | undefined, best = '';
  for (const endpoint of urls) {
    const score = createHash('sha256').update(room.toLowerCase() + ':' + endpoint).digest('hex');
    if (score > best) { best = score; chosen = endpoint; }
  }
  return chosen;
}
