/**
 * The studio in a browser nobody sees: this checkout on a dev server of its own, in a Chrome of its own. Nothing but this computer is
 * reached, so a project can neither be changed nor sent anywhere.
 */
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const CHROMES = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const HEADERS = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
/** What the dev server prepares is kept for the next time. Each of several studios at once has a place of its own. */
function takeCache() {
  const name = path.join(os.tmpdir(), `dawg-studio-vite-${createHash('sha1').update(ROOT).digest('hex').slice(0, 10)}`);
  for (let i = 1; ; i++) {
    const dir = `${name}-${i}`, lock = `${dir}.lock`;
    try { if (!alive(Number(fs.readFileSync(lock, 'utf8')))) fs.rmSync(lock, { force: true }); } catch { /* nobody has it */ }
    try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); return { dir, leave: () => fs.rmSync(lock, { force: true }) }; } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
}

/** Asked of the system: left to itself Vite takes its usual port, and two that start together take the same one. */
const freePort = () => new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });

export async function openStudio() {
  const { createServer } = await import('vite'), chrome = CHROMES.find((file) => file && fs.existsSync(file));
  if (!chrome) throw new Error('Chrome was not found. Set CHROME_PATH to it.');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dawg-studio-')), files = new Map(), cache = takeCache();
  const server = await createServer({
    root: ROOT, logLevel: 'error', cacheDir: cache.dir, optimizeDeps: { entries: ['src/dev/studioPage.js'] },
    server: { host: '127.0.0.1', port: await freePort(), strictPort: true, hmr: false, watch: null, headers: HEADERS, proxy: {}, fs: { allow: [ROOT, fs.realpathSync(path.join(ROOT, 'node_modules'))] } },
    plugins: [{ name: 'studio-page', configureServer(s) {
      s.middlewares.use((request, response, next) => {
        const url = request.url.split('?')[0];
        if (url.startsWith('/api')) { response.statusCode = 404; response.end(); return; }
        if (url === '/studio.html') { response.writeHead(200, { ...HEADERS, 'content-type': 'text/html' }); response.end('<!doctype html><meta charset="utf-8"><title>studio</title>'); return; }
        if (files.has(url)) { response.writeHead(200, { ...HEADERS, 'content-type': 'application/octet-stream' }); response.end(files.get(url)); return; }
        next();
      });
    } }],
  });
  let browser = null, socket = null;
  const said = [], blocked = new Set(), waiting = new Map();
  const close = async () => {
    try { socket?.send(JSON.stringify({ id: 0, method: 'Browser.close' })); } catch { /* it is gone already */ }
    for (let i = 0; i < 30 && browser && browser.exitCode === null; i++) await wait(100);
    if (browser?.exitCode === null) browser.kill();
    await server.close(); cache.leave();
    for (let i = 0; i < 10; i++) { try { fs.rmSync(work, { recursive: true, force: true }); break; } catch { await wait(200); } } // Chrome lets go of its files a little later
  };
  try {
    await server.listen();
    const address = `http://127.0.0.1:${server.httpServer.address().port}`, profile = path.join(work, 'chrome');
    browser = spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--autoplay-policy=no-user-gesture-required', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
    let port = null;
    for (let i = 0; i < 150 && !port; i++) { await wait(100); try { [port] = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n'); } catch { /* not there yet */ } }
    if (!port) throw new Error('Chrome did not start');
    socket = new WebSocket((await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('Chrome does not answer')); });
    let last = 0;
    const fail = (why) => { for (const { reject } of waiting.values()) reject(new Error(why)); waiting.clear(); };
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { waiting.set(++last, { resolve, reject }); socket.send(JSON.stringify({ id: last, method, params, sessionId })); });
    socket.onclose = () => fail('Chrome closed');
    socket.onmessage = ({ data }) => {
      const { id, result, error, method, params, sessionId } = JSON.parse(data);
      if (id) { const one = waiting.get(id); waiting.delete(id); if (error) one?.reject(new Error(error.message)); else one?.resolve(result); return; }
      if (method === 'Fetch.requestPaused') {
        const { url, method: how } = params.request, own = how === 'GET' && (url.startsWith(address) || /^(data|blob):/.test(url));
        if (!own) blocked.add(url.split('?')[0].slice(0, 160));
        send(own ? 'Fetch.continueRequest' : 'Fetch.failRequest', { requestId: params.requestId, ...(!own && { errorReason: 'BlockedByClient' }) }, sessionId).catch(() => {});
      } else if (method === 'Inspector.targetCrashed') fail('The page crashed');
      else if (method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(params.type)) said.push(params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300));
    };
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' }), { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    for (const domain of ['Runtime', 'Inspector', 'Page']) await send(`${domain}.enable`, {}, sessionId);
    await send('Fetch.enable', { patterns: [{ urlPattern: 'http*' }] }, sessionId);
    await send('Page.navigate', { url: `${address}/studio.html` }, sessionId);
    const evaluate = async (code, returnByValue = true) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue }, sessionId);
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
      return returnByValue ? result.value : result;
    };
    // On a busy computer the page takes its time, and until then this would be said to an empty one
    for (let i = 0; await evaluate('return document.title').catch(() => null) !== 'studio'; i++) { if (i > 300) throw new Error('The page did not open'); await wait(100); }
    // With an empty cache Vite prepares packages while the page already loads, and drops what it handed out before. A page that failed keeps failing, so it is opened anew
    for (let i = 0; ; i++) {
      try { await evaluate("await import('/src/dev/studioPage.js')"); break; } catch (error) {
        if (i === 3 || !/dynamically imported module|context was destroyed/i.test(error.message)) throw error;
        await send('Page.navigate', { url: `${address}/studio.html?${i}` }, sessionId); await wait(1000);
      }
    }

    /** Numbers of the page, without the limit that one message has. */
    const numbers = async (code) => {
      const { objectId } = await evaluate(`return new Blob([${code}])`, false), { uuid } = await send('IO.resolveBlob', { objectId }, sessionId), parts = [], handle = `blob:${uuid}`;
      for (;;) { const { data, base64Encoded, eof } = await send('IO.read', { handle, size: 2e6 }, sessionId); parts.push(Buffer.from(data, base64Encoded ? 'base64' : 'latin1')); if (eof) break; }
      await send('IO.close', { handle }, sessionId);
      const all = Buffer.concat(parts); return new Float32Array(all.buffer.slice(all.byteOffset, all.byteOffset + all.length));
    };
    const give = (bytes) => { const url = `/given/${files.size}`; files.set(url, bytes); return url; };
    const giveMap = (sound) => sound && { ...sound, map: { ...sound.map, level: undefined, url: give(Buffer.from(sound.map.level.buffer, sound.map.level.byteOffset, sound.map.level.byteLength)) } };
    return {
      said, blocked, close, raw: evaluate,
      open: (project) => evaluate(`return studio.open(await (await fetch('${give(Buffer.from(JSON.stringify(project)))}')).json())`),
      effects: async () => new Map(await evaluate('return studio.effects()')),
      gridFor: (bar, bars) => evaluate(`return studio.gridFor(${bar}, ${bars})`),
      async render(part, withChannels) {
        const { rate, channels } = await evaluate(`return studio.render(${JSON.stringify(part)}, ${Boolean(withChannels)})`), sounds = [];
        for (let i = 0; i <= channels.length; i++) sounds.push({ rate, channels: [await numbers(`studio.sounds[${i}][0]`), await numbers(`studio.sounds[${i}][1]`)] });
        return { mix: sounds[0], channels: new Map(channels.map((id, i) => [id, sounds[i + 1]])) };
      },
      async paint(pictures, width = 1500, height = 560) {
        const sent = pictures.map((p) => ({ ...p, sound: giveMap(p.sound), against: giveMap(p.against) }));
        return Buffer.from((await evaluate(`return studio.paint(await (await fetch('${give(Buffer.from(JSON.stringify(sent)))}')).json(), ${width}, ${height})`)).split(',')[1], 'base64');
      },
    };
  } catch (error) { await close(); throw error; }
}
