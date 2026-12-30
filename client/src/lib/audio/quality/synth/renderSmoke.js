import { ZenithSynthInstrument } from '@/lib/audio/instruments/synth/ZenithSynthInstrument';
import { VASynthInstrument } from '@/lib/audio/instruments/synth/VASynthInstrument';
import { tempo } from '@/lib/audio/synth/LFO';
import { analyse, summarise, BANDS } from '@/features/mixer/reference/mixMeasure';
import { resolveFactory } from './registry';
import { roleFixture, scheduleFixture } from './fixtures';
import { measurePCM, smokeFindings } from './pcmMetrics';

const classes = { zenith: ZenithSynthInstrument, vasynth: VASynthInstrument };
const encoder = new TextEncoder();
async function hash(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('');
}
const canonical = (value) => JSON.stringify(value, (_, item) =>
  item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]])) : item);
const jsonHash = (value) => hash(encoder.encode(canonical(value)));

async function pcmHash(channels) {
  // Specify planar little-endian IEEE float32, independent of host endianness.
  const frames = channels[0].length;
  const bytes = new ArrayBuffer(frames * channels.length * 4);
  const view = new DataView(bytes);
  channels.forEach((ch, c) => {
    for (let i = 0; i < frames; i++) view.setFloat32((c * frames + i) * 4, ch[i], true);
  });
  return hash(bytes);
}

export async function renderSmoke(subject, { sampleRate = 48000, voicing = 1, mode = 'FACTORY' } = {}) {
  if (!['FACTORY', 'PRE_FX'].includes(mode)) throw new Error(`Unsupported smoke mode: ${mode}`);
  const resolved = resolveFactory(subject.engineType, subject.presetName, voicing);
  const fixture = roleFixture(resolved.role, resolved.patch.voiceMode);
  const schedule = scheduleFixture(fixture, sampleRate);
  const metadata = {
    subject: { factoryId: resolved.factoryId, engineType: resolved.engineType, presetName: resolved.presetName, role: resolved.role },
    voicing, mode, renderPath: 'production-instrument-offline-direct', fixture, schedule,
    // Direct instrument path is not RenderEngine export, not ADC parity, and not realtime.
    patchHash: await jsonHash(resolved.patch),
    enginePatchHash: await jsonHash(resolved.enginePatch),
    fixtureHash: await jsonHash(fixture),
  };
  const ctx = new OfflineAudioContext(2, schedule.frameCount, sampleRate);
  const bpmBefore = tempo.bpm;
  const originalError = console.error;
  const engineErrors = [], trace = [];
  let instrument;
  try {
    tempo.bpm = fixture.bpm;
    // The wrappers catch some note errors internally; preserve those as evidence.
    console.error = (...args) => { engineErrors.push(args.map(String).join(' ')); originalError(...args); };
    const Instrument = classes[resolved.engineType];
    instrument = new Instrument({
      id: `sqb-${resolved.pickerId}`, name: resolved.presetName, type: resolved.engineType,
      presetName: resolved.presetName, ...resolved.patch,
    }, ctx);
    await instrument.initialize();
    if (!instrument.isInitialized || !instrument.output || instrument.lowLoadMode) throw new Error('Instrument initialization or quality mode mismatch');
    const output = mode === 'PRE_FX' ? instrument.masterGain : instrument.output;
    if (!output) throw new Error('No selected output');
    output.connect(ctx.destination);
    for (const event of schedule.events) {
      const time = event.frame / sampleRate;
      if (event.type === 'on') instrument.noteOn(event.midi, event.velocity, time);
      else instrument.noteOff(event.midi, time);
      const active = instrument.activeNotes.has(event.midi);
      trace.push({ ...event, active, stateMatches: active === (event.type === 'on') });
    }
    const buffer = await ctx.startRendering();
    if (buffer.length !== schedule.frameCount || buffer.sampleRate !== sampleRate || buffer.numberOfChannels !== 2) throw new Error('Unexpected render shape');
    const channels = [buffer.getChannelData(0), buffer.getChannelData(1)];
    const metrics = measurePCM(channels, sampleRate, schedule.startFrame, schedule.endFrame);
    const findings = smokeFindings(metrics, trace, engineErrors);
    const valid = metrics.nonFinite === 0 && metrics.musicalRmsDbfs !== null;
    let referenceMeter = null;
    if (valid) {
      const mix = analyse(channels, sampleRate);
      const part = summarise(mix, schedule.startFrame / sampleRate, schedule.endFrame / sampleRate);
      // Existing meter is useful diagnostics; do not claim verified BS.1770 conformance/true peak.
      referenceMeter = {
        status: 'UNVALIDATED_DIAGNOSTIC', integratedLufsEstimate: part.lufs,
        fullClipPeakEstimateDbtp: summarise(mix).peak,
        bandRelativeLufs: Object.fromEntries(BANDS.map((band, i) => [band.id, part.bands[i]])),
      };
    }
    return {
      ...metadata, eventTrace: trace, engineErrors,
      rawPcmSha256: await pcmHash(channels), pcmEncoding: 'stereo-planar-f32le',
      metrics, referenceMeter, findings,
      smokeStatus: findings.some((finding) => finding.severity === 'FAIL') ? 'FAIL' : 'PASS',
      engineGate: 'INCOMPLETE', presetGate: 'INCOMPLETE', humanGate: 'NOT_RUN', humanScore: null, approval: null,
    };
  } finally {
    console.error = originalError;
    try { instrument?.dispose(); } finally { tempo.bpm = bpmBefore; }
  }
}
