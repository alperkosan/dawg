// The disk and download routes share a single PCM encoder. Consume or snapshot
// each view before advancing. Stereo float32 uses one 512 KiB scratch buffer.
const BLOCK_FRAMES = 65536;

function* encodeWav(audio, bitDepth, legacy16 = false) {
  const { numberOfChannels: count, length, sampleRate } = audio;
  if (![16, 24, 32].includes(bitDepth)) throw new RangeError('WAV requires 16, 24 or 32 bits');
  const bytes = bitDepth / 8;
  const stride = count * bytes;
  const dataLength = length * stride;
  if (!Number.isSafeInteger(length) || length < 0 || !Number.isSafeInteger(count) || count < 1 ||
      stride > 65535 || !Number.isSafeInteger(sampleRate) || sampleRate <= 0 || sampleRate * stride > 0xffffffff) {
    throw new RangeError('Invalid WAV dimensions');
  }
  // RIFF chunks start on even byte offsets. The pad is part of RIFF, not PCM.
  const pad = dataLength % 2;
  if (dataLength + pad > 0xffffffff - 36) throw new RangeError('Audio exceeds the 4 GiB RIFF/WAV limit');

  const header = new DataView(new ArrayBuffer(44));
  const tag = (offset, text) => {
    for (let i = 0; i < 4; i++) header.setUint8(offset + i, text.charCodeAt(i));
  };
  tag(0, 'RIFF');
  header.setUint32(4, dataLength + pad + 36, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, bitDepth === 32 ? 3 : 1, true);
  header.setUint16(22, count, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * stride, true);
  header.setUint16(32, stride, true);
  header.setUint16(34, bitDepth, true);
  tag(36, 'data');
  header.setUint32(40, dataLength, true);
  yield new Uint8Array(header.buffer);

  const sides = Array.from({ length: count }, (_, index) => audio.getChannelData(index));
  const view = new DataView(new ArrayBuffer(Math.min(BLOCK_FRAMES, length) * stride));
  for (let start = 0; start < length; start += BLOCK_FRAMES) {
    const end = Math.min(start + BLOCK_FRAMES, length);
    let pos = 0;
    for (let i = start; i < end; i++) {
      for (let c = 0; c < count; c++) {
        const value = sides[c][i];
        if (bitDepth === 32) {
          view.setFloat32(pos, value, true);
        } else {
          const sample = Math.max(-1, Math.min(1, value));
          if (bitDepth === 16) {
            const pcm = sample * (sample < 0 ? 32768 : 32767);
            // The synchronous consolidation cache historically truncates instead of rounding.
            view.setInt16(pos, legacy16 ? pcm : Math.round(pcm), true);
          } else {
            const pcm = Math.round(sample * (sample < 0 ? 8388608 : 8388607));
            view.setUint16(pos, pcm & 0xffff, true);
            view.setUint8(pos + 2, (pcm >> 16) & 0xff);
          }
        }
        pos += bytes;
      }
    }
    yield new Uint8Array(view.buffer, 0, pos);
  }
  if (pad) yield new Uint8Array(1);
}

export function wavBlob(audio, bitDepth = 16, legacy16 = false) {
  const parts = [];
  for (const block of encodeWav(audio, bitDepth, legacy16)) parts.push(new Blob([block]));
  return new Blob(parts, { type: 'audio/wav' });
}

export async function writeWavFile(handle, audio, bitDepth = 16, onProgress) {
  const blocks = encodeWav(audio, bitDepth);
  const header = blocks.next().value; // Validate first. Do not open a file for invalid input.
  const writable = await handle.createWritable();
  let bytes = header.byteLength;
  const total = new DataView(header.buffer).getUint32(4, true) + 8;
  try {
    await writable.write(header);
    for (const block of blocks) {
      await writable.write(block);
      bytes += block.byteLength;
      onProgress?.(bytes / total);
    }
    await writable.close();
    return bytes;
  } catch (error) {
    try { await writable.abort(); } catch { /* preserve the original write error */ }
    throw error;
  }
}

/** The bits that keep a sound whole. Without the master a mix may well be louder than full scale, and whole numbers would cut that off. */
export function lossless(buffer) {
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    for (const x of buffer.getChannelData(c)) if (x > 1 || x < -1) return 32;
  }
  return 24;
}
