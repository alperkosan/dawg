// Run from the client package. Requires an installed Chromium-compatible browser;
// no Playwright/browser download or extra runtime dependencies.
import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { values: args } = parseArgs({ options: {
  pilot: { type: 'boolean' }, all: { type: 'boolean' }, inventory: { type: 'boolean' },
  engine: { type: 'string' }, preset: { type: 'string' }, rate: { type: 'string', default: '48000' },
  voicing: { type: 'string', default: '1' }, mode: { type: 'string', default: 'FACTORY' },
  repeat: { type: 'string', default: '1' }, browser: { type: 'string' }, out: { type: 'string' },
  timeout: { type: 'string', default: '600' },
} });

function browserPath() {
  const candidates = [args.browser, process.env.SQB_CHROME, 'google-chrome', 'chromium', 'chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  for (const candidate of candidates.filter(Boolean)) {
    const command = candidate.includes(path.sep) ? candidate : spawnSync('which', [candidate], { encoding: 'utf8' }).stdout?.trim();
    if (!command) continue;
    try { accessSync(command, constants.X_OK); } catch { continue; }
    const version = spawnSync(command, ['--version'], { encoding: 'utf8', timeout: 10000 });
    if (version.status === 0) return command;
  }
  throw new Error('No working Chromium executable. Install Chrome/Chromium or set SQB_CHROME / --browser.');
}
function rev(args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : null;
}
const sourceCommit = rev(['rev-parse', 'HEAD']);
const worktreeState = rev(['status', '--porcelain']);
const provenance = { sourceCommit, worktreeState };
const pilot = args.pilot || !(args.all || args.engine || args.preset || args.inventory);
const selection = { pilot, engineType: args.engine, presetName: args.preset };
const outputPath = path.resolve(root, args.out || `.dawg-logs/quality/sqb-${new Date().toISOString().replaceAll(':', '-')}.json`);
const listening = { status: 'NOT_RUN', humanScore: null, validListeners: 0 };
function save(report) {
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, JSON.stringify({ ...report, provenance }, null, 2) + '\n');
  console.log(`Report: ${outputPath}`);
}

let server, browser, profile, timer;
try {
  if (args.pilot && args.all) throw new Error('Use either --pilot or --all');
  if (!['44100', '48000', '96000'].includes(args.rate) || !['0', '1'].includes(args.voicing) ||
      !['FACTORY', 'PRE_FX', 'both'].includes(args.mode) || !['1', '2'].includes(args.repeat)) throw new Error('Invalid rate, voicing, mode or repeat');
  const timeout = Number(args.timeout);
  if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 3600) throw new Error('Invalid timeout (seconds)');
  const executable = args.inventory ? null : browserPath();
  const { createServer } = await import('vite');
  const token = randomBytes(24).toString('hex');
  let settle;
  const finished = new Promise((resolve) => { settle = resolve; });
  let gotReport = false;
  server = await createServer({
    root, configFile: false, resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0, strictPort: true, open: false },
    plugins: [{
      name: 'sqb-loopback-result',
      configureServer(vite) {
        vite.middlewares.use('/__sqb_result', (req, res) => {
          if (req.method !== 'POST' || req.headers['x-sqb-token'] !== token || gotReport) { res.statusCode = 403; res.end(); return; }
          let bytes = 0;
          const chunks = [];
          req.on('data', (chunk) => {
            bytes += chunk.length;
            if (bytes > 16 * 1024 * 1024) { req.destroy(); return; }
            chunks.push(chunk);
          });
          req.on('end', () => {
            try {
              const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              if (data.scope !== 'instrument-pcm-smoke' || !Array.isArray(data.rows) ||
                  data.listening?.humanScore !== null || data.approval !== null ||
                  data.rows.some((row) => row.humanScore !== null || row.approval !== null)) throw new Error('Unexpected report');
              gotReport = true;
              res.statusCode = 200; res.end('OK'); settle({ data });
            } catch { res.statusCode = 400; res.end(); }
          });
        });
      },
    }],
  });
  const { selectSubjects, resolveFactory } = await server.ssrLoadModule('/src/lib/audio/quality/synth/registry.js');
  const selected = selectSubjects(selection);
  if (args.inventory) {
    const rows = selected.map((subject) => {
      const current = resolveFactory(subject.engineType, subject.presetName, 1);
      const legacy = resolveFactory(subject.engineType, subject.presetName, 0);
      return { ...subject, currentVoicing: current.voicing, legacyVoicing: legacy.voicing, pcmStatus: 'NOT_MEASURED', humanScore: null, approval: null };
    });
    save({ schemaVersion: 1, scope: 'inventory', count: rows.length, rows, listening, approval: null });
    console.log(`${rows.length} exact factory presets resolved (no audio rendered).`);
  } else {
    await server.listen();
    const address = server.httpServer.address();
    const target = new URL(`http://127.0.0.1:${address.port}/quality/synth.html`);
    target.searchParams.set('resultToken', token);
    for (const [key, value] of Object.entries({ pilot: pilot ? '1' : '0', engine: args.engine, preset: args.preset, rate: args.rate, mode: args.mode, voicing: args.voicing, repeat: args.repeat })) {
      if (value != null) target.searchParams.set(key, value);
    }
    profile = mkdtempSync(path.join(tmpdir(), 'dawg-sqb-'));
    browser = spawn(executable, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--mute-audio', `--user-data-dir=${profile}`, target.href], { stdio: 'ignore' });
    browser.once('error', (error) => settle({ error: String(error) }));
    browser.once('exit', (code, signal) => settle({ error: `Browser exited: ${code ?? signal}` }));
    timer = setTimeout(() => settle({ error: 'PCM smoke timed out' }), timeout * 1000);
    const { data, error } = await finished;
    if (error) throw new Error(error);
    const modes = args.mode === 'both' ? ['PRE_FX', 'FACTORY'] : [args.mode];
    const expected = new Set(selected.flatMap((s) => modes.map((m) => `${s.factoryId}/${m}`)));
    const actual = new Set(data.rows.map((r) => `${r.subject?.factoryId}/${r.mode}`));
    const complete = !data.fatal && data.rows.length === expected.size && actual.size === expected.size && [...expected].every((id) => actual.has(id));
    save({ ...data, complete });
    console.log(`PCM smoke: ${JSON.stringify(data.counts)}; complete=${complete}. Human score: null.`);
    if (!complete) process.exitCode = 3;
    else if (data.rows.some((r) => r.smokeStatus !== 'PASS')) process.exitCode = 1;
    else if (data.rows.some((r) => r.repeatability?.status === 'DIFFERENT')) process.exitCode = 2;
  }
} catch (error) {
  save({ schemaVersion: 1, scope: args.inventory ? 'inventory' : 'instrument-pcm-smoke', status: 'NOT_COMPLETED', error: String(error), listening, approval: null });
  console.error(String(error));
  process.exitCode = 3;
} finally {
  clearTimeout(timer);
  if (browser && browser.exitCode === null && browser.signalCode === null) {
    const exited = new Promise((resolve) => browser.once('exit', resolve));
    browser.kill();
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 1500))]);
    if (browser.exitCode === null && browser.signalCode === null) browser.kill('SIGKILL');
  }
  await server?.close();
  if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
