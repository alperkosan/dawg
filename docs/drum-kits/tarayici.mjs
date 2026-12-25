import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
export async function launch({ flags = [], headless = true, prefs = null } = {}) {
  const dir = mkdtempSync(process.env.TMPB || tmpdir() + '/cb-');
  if (prefs) { mkdirSync(dir + '/Default'); writeFileSync(dir + '/Default/Preferences', JSON.stringify(prefs)); }
  const p = spawn('google-chrome', [...(headless ? ['--headless=new'] : []), '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--window-size=1600,900', ...flags, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const stop = () => { try { p.kill('SIGKILL'); } catch {} }; process.on('exit', stop); for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => process.exit(1));
  const ws = await new Promise((ok, no) => { let s = ''; p.stderr.on('data', d => { s += d; const m = s.match(/ws:\/\/\S+/); if (m) ok(m[0]); }); p.on('exit', () => no(new Error(s))); });
  const sock = new WebSocket(ws); await new Promise(r => sock.onopen = r);
  let id = 0; const pend = new Map(), subs = [];
  sock.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q[1](new Error(JSON.stringify(m.error))) : q[0](m.result); } else subs.forEach(f => f(m)); };
  const send = (method, params = {}, sessionId) => new Promise((a, b) => { const i = ++id; pend.set(i, [a, b]); sock.send(JSON.stringify({ id: i, method, params, sessionId })); });
  async function page(url) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const s = (m, x) => send(m, x, sessionId);
    const logs = [];
    subs.push(m => { if (m.sessionId !== sessionId) return; if (m.method === 'Runtime.consoleAPICalled') logs.push(m.params.type + ': ' + m.params.args.map(a => a.value ?? a.description).join(' ')); if (m.method === 'Runtime.exceptionThrown') logs.push('EXC: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text)); });
    await s('Runtime.enable'); await s('Page.enable');
    await s('Page.addScriptToEvaluateOnNewDocument',{source:'performance.setResourceTimingBufferSize(20000)'}); await s('Page.navigate', { url });
    const ev = async (code) => { code=code.replace(/import\('(\/src\/[^']+)'\)/g,"import(performance.getEntriesByType('resource').map(e=>e.name).filter(n=>n.split('?')[0].endsWith('$1')).pop()||'$1')"); const r = await s('Runtime.evaluate', { expression: `(()=>{const S=(globalThis.__sakla ||= new Set());const q=(async()=>{${code}\n})();S.add(q);const k=setInterval(()=>S.size,500);const b=()=>{S.delete(q);clearInterval(k)};q.then(b,b);return q})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
    return { s, ev, logs, on: f => subs.push(m => m.sessionId === sessionId && f(m)) };
  }
  return { page, send, on: f => subs.push(f), pid: p.pid, close: async () => { try { await send('Browser.close'); } catch {} await new Promise(r => setTimeout(r, 300)); try { rmSync(dir, { recursive: true, force: true }); } catch {} } };
}
export const sleep = ms => new Promise(r => setTimeout(r, ms));

// Kullanicinin site ayarlarindan verdigi MIDI izni
const allow = { 'http://localhost:5199,*': { setting: 1, last_modified: '13400000000000000' } };
export const MIDI_PREFS = { profile: { content_settings: { exceptions: { midi: allow, midi_sysex: allow } } } };
