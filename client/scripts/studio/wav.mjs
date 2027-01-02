/** Sound files as channels of numbers. WAV is read here; everything else, and other rates, goes through ffmpeg. */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

function readWav(bytes) {
  if (bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WAVE') return null;
  let format = null;
  for (let at = 12; at + 8 <= bytes.length;) {
    const id = bytes.toString('latin1', at, at + 4), size = bytes.readUInt32LE(at + 4), body = at + 8;
    if (id === 'fmt ') {
      const kind = bytes.readUInt16LE(body);
      format = { kind: kind === 0xfffe ? bytes.readUInt16LE(body + 24) : kind, count: bytes.readUInt16LE(body + 2), rate: bytes.readUInt32LE(body + 4), bits: bytes.readUInt16LE(body + 14) };
    } else if (id === 'data' && format) {
      const { kind, count, rate, bits } = format, wide = bits / 8, end = Math.min(bytes.length, body + size), length = Math.floor((end - body) / wide / count);
      const read = kind === 3 && bits === 32 ? (i) => bytes.readFloatLE(i) : kind === 1 && [16, 24, 32].includes(bits) ? (i) => bytes.readIntLE(i, wide) / 2 ** (bits - 1) : null;
      if (!read) return null;
      const channels = Array.from({ length: Math.min(2, count) }, () => new Float32Array(length));
      for (let i = 0; i < length; i++) channels.forEach((c, side) => { c[i] = read(body + (i * count + side) * wide); });
      return { channels, rate };
    }
    at = body + size + (size % 2);
  }
  return null;
}

export function readSound(file) {
  if (!fs.existsSync(file)) throw new Error(`No such file: ${file}`);
  const own = /\.wav$/i.test(file) && readWav(fs.readFileSync(file));
  if (own) return own;
  const rate = 44100, { status, stdout, stderr, error } = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '2', '-ar', String(rate), '-'], { maxBuffer: 2 ** 31 - 1 });
  if (error) throw new Error(`ffmpeg is needed to read ${file}: ${error.message}`);
  if (status) throw new Error(`ffmpeg could not read ${file}: ${stderr}`);
  const length = stdout.length >> 3, channels = [new Float32Array(length), new Float32Array(length)];
  for (let i = 0; i < length; i++) { channels[0][i] = stdout.readFloatLE(i * 8); channels[1][i] = stdout.readFloatLE(i * 8 + 4); }
  return { channels, rate };
}

/** 32-bit float: a mix above 0 dB stays what it is. */
export function writeSound(file, { channels, rate }) {
  const count = channels.length, length = channels[0].length, bytes = Buffer.alloc(44 + length * count * 4);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(3, 20); bytes.writeUInt16LE(count, 22); bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * count * 4, 28); bytes.writeUInt16LE(count * 4, 32); bytes.writeUInt16LE(32, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(length * count * 4, 40);
  for (let i = 0; i < length; i++) for (let c = 0; c < count; c++) bytes.writeFloatLE(channels[c][i], 44 + (i * count + c) * 4);
  fs.writeFileSync(file, bytes);
}
