import { readFileSync } from 'node:fs';

// The approved trial patterns, rebuilt from the app's own samples without any hit labels.
export function material(BPM) {
  const SR = 44100, OLCU = 2;
  const ADIM = Math.round(SR * 60 / BPM / 4), N = ADIM * 16 * OLCU;
  const davul = new Float32Array(N), sub = new Float32Array(N), tus = new Float32Array(N);

  function ses(yol) {
    const w = readFileSync('public/audio/samples/' + yol + '.wav');
    const fmt = w.indexOf('fmt ') + 8, start = w.indexOf('data') + 8;
    const size = w.readUInt16LE(fmt + 14) / 8;
    const read = i => size === 4 ? w.readFloatLE(i) : w.readIntLE(i, size) / 2 ** (8 * size - 1);
    const x = new Float32Array(w.readUInt32LE(start - 4) / (size * 2));
    for (let i = 0, j = start; i < x.length; i++, j += 2 * size) x[i] = (read(j) + read(j + size)) / 2;
    return { x, sr: w.readUInt32LE(fmt + 4) };
  }
  /** Örneği adıma koyar; perde oranı, süre ve sön dahil. Döngü sonunu aşan kuyruk başa döner. */
  function vur(hedef, { x, sr }, adim, kazanc, { oran = 1, sure = 99 } = {}) {
    const hiz = (sr / SR) * oran, son = Math.min((x.length - 2) / hiz, sure * SR * 90 / BPM), son0 = son - 0.02 * SR;
    for (let i = 0; i < son; i++) {
      const p = i * hiz, k = p | 0, f = p - k;
      const v = (x[k] + (x[k + 1] - x[k]) * f) * kazanc * (i > son0 ? (son - i) / (son - son0) : 1);
      hedef[(adim * ADIM + i) % N | 0] += v;
    }
  }

  const kick = ses('drums/kick'), snare = ses('drums/snare'), hat = ses('drums/hihat'), acik = ses('drums/openhat'), bas = ses('drums/808');
  for (const [a, g] of [[0, .4], [6, .3], [10, .38], [16, .4], [23, .3], [26, .38]]) vur(davul, kick, a, g);
  // Son trampet bilerek fazla: işlerden biri bu
  for (const [a, g] of [[4, .4], [12, .42], [20, .4], [28, .88]]) vur(davul, snare, a, g);
  for (let a = 0; a < 32; a += 2) vur(davul, hat, a, a % 4 ? .1 : .15);
  vur(davul, acik, 14, .22);

  // 808: notaların yüksekliği bilerek düzensiz (8 dB); perde Fa, La bemol, Do, Mi bemol
  const p808 = (yari) => 2 ** (yari / 12);
  for (const [a, g, y, s] of [[0, .62, 5, .95], [6, .3, 5, .6], [10, .5, 8, .95], [16, .56, 12, .95], [22, .25, 12, .6], [26, .4, 3, .95]]) vur(sub, bas, a, g, { oran: p808(y), sure: s });

  const nota = Object.fromEntries(['F2', 'C3', 'F3', 'C4', 'F4', 'C5'].map((n) => [n, ses('instruments/rhodes/' + n)]));
  const MIDI = { F2: 41, C3: 48, F3: 53, C4: 60, F4: 65, C5: 72 };
  const cal = (m, a, g, sure) => {
    const yakin = Object.keys(MIDI).reduce((b, n) => (Math.abs(MIDI[n] - m) < Math.abs(MIDI[b] - m) ? n : b));
    vur(tus, nota[yakin], a, g, { oran: 2 ** ((m - MIDI[yakin]) / 12), sure });
  };
  const akor = (notalar, a, g, sure) => notalar.forEach((m, i) => cal(m, a + i * .06, g * (1 - i * .06), sure));
  akor([53, 60, 63, 67, 72], 0, .17, 1.5); cal(75, 7, .13, .5); cal(72, 10, .15, .9);
  akor([56, 60, 63, 70], 16, .17, 1.5); cal(70, 22, .12, .5); cal(67, 24, .15, .5); cal(63, 27, .13, .8);
  const pcm = x => x.map(v => Math.max(-1, Math.min(1, Math.round(v * 32767) / 32767)));
  const drums = pcm(davul), bass = pcm(sub), keys = pcm(tus);
  return { drums, bass, keys, loop: drums.map((v, i) => 0.62 * (v + bass[i]) + 0.5 * keys[i]) };
}
