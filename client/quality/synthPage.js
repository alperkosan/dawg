import { selectSubjects } from '@/lib/audio/quality/synth/registry';
import { renderSmoke } from '@/lib/audio/quality/synth/renderSmoke';

const runButton = document.getElementById('run');
const saveButton = document.getElementById('save');
const progress = document.getElementById('progress');
const status = document.getElementById('status');
const output = document.getElementById('output');
const params = new URLSearchParams(location.search);
let report = null;

async function run() {
  runButton.disabled = true;
  saveButton.disabled = true;
  output.textContent = '';
  const rows = [];
  let fatal = null;
  const options = {
    pilot: params.get('pilot') === '1' || (!params.has('pilot') && !params.has('preset') && !params.has('engine')),
    engineType: params.get('engine') || undefined,
    presetName: params.get('preset') || undefined,
    sampleRate: Number(params.get('rate') || 48000),
    voicing: Number(params.get('voicing') || 1),
    mode: params.get('mode') || 'FACTORY',
    repeat: Number(params.get('repeat') || 1),
  };
  try {
    if (!['FACTORY', 'PRE_FX', 'both'].includes(options.mode) || ![1, 2].includes(options.repeat)) throw new Error('Invalid mode or repeat');
    if (![44100, 48000, 96000].includes(options.sampleRate) || ![0, 1].includes(options.voicing)) throw new Error('Invalid rate or voicing');
    if (typeof OfflineAudioContext === 'undefined') throw new Error('OfflineAudioContext unavailable');
    const selected = selectSubjects(options);
    const modes = options.mode === 'both' ? ['PRE_FX', 'FACTORY'] : [options.mode];
    progress.max = selected.length * modes.length;
    progress.value = 0;
    for (const subject of selected) {
      for (const mode of modes) {
        status.textContent = `Rendering ${subject.factoryId} / ${mode} (${progress.value + 1}/${progress.max})`;
        try {
          const row = await renderSmoke(subject, { ...options, mode });
          if (options.repeat === 2) {
            const again = await renderSmoke(subject, { ...options, mode });
            row.repeatability = {
              status: row.rawPcmSha256 === again.rawPcmSha256 ? 'EXACT_MATCH' : 'DIFFERENT',
              secondRawPcmSha256: again.rawPcmSha256,
              secondSmokeStatus: again.smokeStatus,
            };
            if (again.smokeStatus !== 'PASS') row.smokeStatus = 'FAIL';
          }
          rows.push(row);
        } catch (error) {
          rows.push({ subject, mode, smokeStatus: 'ERROR', error: String(error), metrics: null,
            engineGate: 'INCOMPLETE', presetGate: 'INCOMPLETE', humanGate: 'NOT_RUN', humanScore: null, approval: null });
        }
        progress.value++;
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
  } catch (error) {
    fatal = String(error);
  }
  const counts = Object.fromEntries(['PASS', 'FAIL', 'ERROR'].map((key) => [key, rows.filter((row) => row.smokeStatus === key).length]));
  report = {
    schemaVersion: 1, scope: 'instrument-pcm-smoke', browser: navigator.userAgent,
    generatedAt: new Date().toISOString(), options, counts, fatal, rows,
    listening: { status: 'NOT_RUN', humanScore: null, validListeners: 0 }, approval: null,
  };
  output.textContent = JSON.stringify(report, null, 2);
  status.textContent = fatal ? fatal : `Done: ${counts.PASS} smoke pass, ${counts.FAIL} fail, ${counts.ERROR} error.`;
  saveButton.disabled = false;
  runButton.disabled = false;
  // CLI creates a random, one-use token on a loopback-only Vite server.
  if (params.has('resultToken')) {
    const response = await fetch('/__sqb_result', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-SQB-Token': params.get('resultToken') }, body: JSON.stringify(report) });
    if (!response.ok) status.textContent += ' Report transfer failed.';
  }
}

runButton.addEventListener('click', () => { run().catch((error) => { status.textContent = String(error); }); });
saveButton.addEventListener('click', () => {
  if (!report) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'sqb-smoke.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
});
if (params.has('resultToken')) runButton.click();
