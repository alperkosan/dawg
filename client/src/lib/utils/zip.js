/** Reads zip files with what the browser has. Nothing is unpacked before it is asked for, so a pack of 2 GB costs no memory. */
const END = 0x06054b50, ENTRY = 0x02014b50, MAX_COMMENT = 0xffff;

const broken = () => Object.assign(new Error('Not a zip file that can be read'), { code: 'zip' });
const viewOf = async (blob) => new DataView(await blob.arrayBuffer());

/** Older programs write names in the letters of their system and do not say which */
function nameOf(bytes, isUtf8) {
  try {
    return new TextDecoder('utf-8', { fatal: !isUtf8 }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

async function unpack(zip, { at, packed, method, size }) {
  const head = await viewOf(zip.slice(at, at + 30));
  const start = at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  const data = zip.slice(start, start + packed);
  if (method === 0) return [data];
  const parts = [];
  let length = 0;
  const reader = data.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > size) { // the size it gave was what was checked against the limits
      reader.cancel().catch(() => {});
      throw broken();
    }
    parts.push(value);
  }
  if (length !== size) throw broken();
  return parts;
}

/**
 * @param {Blob} zip
 * @returns {Promise<{ path: string[], size: number, locked: boolean, open: () => Promise<File> }[]>} its files, `path` with the name last
 */
export async function listZip(zip) {
  const tail = await viewOf(zip.slice(Math.max(0, zip.size - 22 - MAX_COMMENT)));
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== END) end--;
  if (end < 0) throw broken();
  const size = tail.getUint32(end + 12, true), offset = tail.getUint32(end + 16, true);
  if (offset + size > zip.size) throw broken(); // also zip64, for files above 4 GB
  const list = await viewOf(zip.slice(offset, offset + size));
  const files = [];
  for (let p = 0; p + 46 <= list.byteLength && list.getUint32(p, true) === ENTRY;) {
    const flags = list.getUint16(p + 8, true), nameLength = list.getUint16(p + 28, true);
    const name = nameOf(new Uint8Array(list.buffer, p + 46, nameLength), Boolean(flags & 0x800));
    const entry = {
      method: list.getUint16(p + 10, true),
      packed: list.getUint32(p + 20, true),
      size: list.getUint32(p + 24, true),
      at: list.getUint32(p + 42, true),
    };
    p += 46 + nameLength + list.getUint16(p + 30, true) + list.getUint16(p + 32, true);
    const path = name.split(/[\\/]/).filter((part) => part && part !== '.' && part !== '..');
    if (/[\\/]$/.test(name) || !path.length) continue; // a folder
    files.push({
      path,
      size: entry.size,
      locked: Boolean(flags & 1),
      open: async () => new File(await unpack(zip, entry), path.at(-1)),
    });
  }
  return files;
}
