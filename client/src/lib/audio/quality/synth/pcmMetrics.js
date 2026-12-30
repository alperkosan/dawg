// Full-buffer sample-domain measurements. These are engineering observations,
// not a score, and sample peak is not true peak.
const db = (amplitude) => amplitude > 0 ? 20 * Math.log10(amplitude) : null;

export function measurePCM(channels, sampleRate, startFrame, endFrame) {
  if (![1, 2].includes(channels.length) || !Number.isFinite(sampleRate) || sampleRate <= 0) throw new Error('Invalid PCM');
  const frames = channels[0].length;
  if (!frames || channels.some((ch) => ch.length !== frames) ||
      !Number.isInteger(startFrame) || !Number.isInteger(endFrame) || startFrame < 0 ||
      endFrame <= startFrame || endFrame > frames) throw new Error('Invalid PCM frame range');
  let peak = 0, sum = 0, regionSum = 0, nonFinite = 0, atOrOverFullScale = 0, first = null;
  let leftPower = 0, rightPower = 0, cross = 0, tailPeak = 0;
  const means = [];
  const tailStart = Math.max(endFrame, frames - Math.round(sampleRate * 0.1));
  for (const ch of channels) {
    let mean = 0;
    for (let i = 0; i < frames; i++) {
      const x = ch[i];
      if (!Number.isFinite(x)) { nonFinite++; continue; }
      const abs = Math.abs(x);
      peak = Math.max(peak, abs);
      if (abs >= 1) atOrOverFullScale++;
      if (abs >= 1e-4 && (first === null || i < first)) first = i;
      sum += x * x;
      mean += x;
      if (i >= startFrame && i < endFrame) regionSum += x * x;
      if (i >= tailStart) tailPeak = Math.max(tailPeak, abs);
    }
    means.push(mean / frames);
  }
  if (channels.length === 2) {
    for (let i = startFrame; i < endFrame; i++) {
      const l = channels[0][i], r = channels[1][i];
      if (!Number.isFinite(l) || !Number.isFinite(r)) continue;
      leftPower += l * l; rightPower += r * r; cross += l * r;
    }
  }
  const rms = Math.sqrt(sum / (frames * channels.length));
  const regionRms = Math.sqrt(regionSum / ((endFrame - startFrame) * channels.length));
  const valid = nonFinite === 0;
  return {
    frames, channels: channels.length, sampleRate, nonFinite, atOrOverFullScale,
    samplePeakDbfs: valid ? db(peak) : null,
    rmsDbfs: valid ? db(rms) : null,
    musicalRmsDbfs: valid ? db(regionRms) : null,
    crestDb: valid && rms > 0 ? db(peak / rms) : null,
    dc: valid ? means : null,
    stereoCorrelation: valid && leftPower > 0 && rightPower > 0 ? Math.max(-1, Math.min(1, cross / Math.sqrt(leftPower * rightPower))) : null,
    // First fixed-threshold crossing, deliberately not labeled attack time.
    firstSignalFrame: valid ? first : null,
    tailPeakDbfs: valid && tailStart < frames ? db(tailPeak) : null,
  };
}

export function smokeFindings(metrics, trace, engineErrors = []) {
  const findings = [];
  if (metrics.nonFinite) findings.push({ severity: 'FAIL', code: 'NON_FINITE_PCM', count: metrics.nonFinite });
  if (metrics.nonFinite === 0 && metrics.musicalRmsDbfs === null) findings.push({ severity: 'FAIL', code: 'SILENT_MUSICAL_REGION' });
  if (!trace.length || trace.some((event) => !event.stateMatches)) findings.push({ severity: 'FAIL', code: 'NOTE_STATE_MISMATCH' });
  if (engineErrors.length) findings.push({ severity: 'FAIL', code: 'ENGINE_ERROR', messages: engineErrors });
  // Float PCM above full scale is a delivery risk, not proof of hard clipping.
  if (metrics.atOrOverFullScale) findings.push({ severity: 'WARN', code: 'FULL_SCALE_RISK', count: metrics.atOrOverFullScale });
  if (metrics.tailPeakDbfs !== null && metrics.tailPeakDbfs > -60) findings.push({ severity: 'WARN', code: 'RESIDUAL_TAIL', peakDbfs: metrics.tailPeakDbfs });
  return findings;
}
