// @vitest-environment node
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { asTheyAre, fromDrop, fromFiles, fromFolder } from '@/lib/audio/soundSources.js';
import { listZip } from '@/lib/utils/zip.js';

const bytes = (text) => new TextEncoder().encode(text);
const file = (name, text = 'sound') => new File([text], name);

/** A zip as programs write them. `packed` is stored as it is when `method` is 0. */
function zip(entries, name = 'Pack.zip') {
  const parts = [], list = [];
  let at = 0;
  for (const { name: path, text = '', method = 8, flags = 0x800, size, raw } of entries) {
    const data = method === 8 ? deflateRawSync(bytes(text)) : bytes(text);
    const nameBytes = raw ?? bytes(path), real = size ?? bytes(text).length;
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(26, nameBytes.length, true);
    head.setUint16(28, 4, true); // an extra field that the list at the end does not have
    parts.push(head.buffer, nameBytes, new Uint8Array(4), data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(8, flags, true);
    entry.setUint16(10, method, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, real, true);
    entry.setUint16(28, nameBytes.length, true);
    entry.setUint32(42, at, true);
    list.push(entry.buffer, nameBytes);
    at += 34 + nameBytes.length + data.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, list.reduce((n, part) => n + part.byteLength, 0), true);
  end.setUint32(16, at, true);
  end.setUint16(20, 7, true);
  return new File([...parts, ...list, end.buffer, 'comment'], name);
}

/** A folder as a browser hands it over in a drop: at most 100 entries at a time */
const folder = (name, children) => ({
  name, isDirectory: true, isFile: false,
  createReader() {
    let at = 0;
    return { readEntries: (ok) => setTimeout(() => { ok(children.slice(at, at + 100)); at += 100; }, 0) };
  },
});
const entry = (f) => ({ name: f.name, isFile: true, isDirectory: false, file: (ok) => ok(f) });
const drop = (...things) => ({
  files: [],
  items: things.map((thing) => ({ kind: 'file', webkitGetAsEntry: () => (thing.isDirectory ? thing : entry(thing)), getAsFile: () => (thing.isDirectory ? null : thing) })),
});
const paths = ({ items }) => items.map((i) => [...i.path, i.name].join('/'));

describe('a folder that is dropped', () => {
  it('is read to the end and keeps its folders', async () => {
    const many = Array.from({ length: 250 }, (_, i) => entry(file(`${i}.wav`)));
    const found = await fromDrop(drop(folder('Trap', [folder('Kicks', many), entry(file('loop.mp3'))]), file('alone.wav')))();
    expect(found.items).toHaveLength(252);
    expect(paths(found)).toEqual(expect.arrayContaining(['Trap/Kicks/0.wav', 'Trap/Kicks/249.wav', 'Trap/loop.mp3', 'alone.wav']));
  });

  it('leaves out what is no sound, and counts only what somebody put there', async () => {
    const inside = ['a.wav', '._a.wav', '.DS_Store', 'Thumbs.db', 'desktop.ini', 'b.aif', 'c.AIF', 'info.txt'].map((n) => entry(file(n)));
    const found = await fromDrop(drop(folder('Mac', [...inside, folder('__MACOSX', [entry(file('x.wav'))]), folder('.git', [entry(file('y.wav'))])])))();
    expect(paths(found)).toEqual(['Mac/a.wav']);
    expect(found.skipped).toEqual({ '.aif': 2, '.txt': 1 });
  });

  it('goes on past a file that cannot be read, and names it', async () => {
    const locked = { name: 'locked.wav', isFile: true, isDirectory: false, file: (_, fail) => fail(new Error('NotReadableError')) };
    const { items } = await fromDrop(drop(folder('F', [locked, entry(file('a.wav'))])))();
    expect(items.map((i) => [i.name, i.refused])).toEqual([['locked.wav', 'broken'], ['a.wav', undefined]]);
  });

  it('can be given up on', async () => {
    const endless = { ...folder('deep', []), createReader: () => folder('', [endless]).createReader() };
    const controller = new AbortController();
    const reading = fromDrop(drop(endless))(controller.signal);
    setTimeout(() => controller.abort(), 30);
    await expect(reading).rejects.toThrow();
  }, 3000);

  it('a folder from the button of the browser is the same', async () => {
    const files = ['Trap/Kicks/a.wav', 'Trap/Kicks/.DS_Store', 'Trap/cover.jpg'].map((p) => Object.defineProperty(file(p.split('/').at(-1)), 'webkitRelativePath', { value: p }));
    const found = await fromFolder(files);
    expect([paths(found), found.skipped]).toEqual([['Trap/Kicks/a.wav'], { '.jpg': 1 }]);
  });
});

describe('a zip file', () => {
  const textOf = async (item) => (await item.open()).text();

  it('is a pack: its folders stay, its files are unpacked when they are needed', async () => {
    const found = await fromFiles([zip([{ name: 'Trap/' }, { name: 'Trap/Kicks/a.wav', text: 'first'.repeat(50) }, { name: 'Trap/b.wav', text: 'second', method: 0 },
      { name: '__MACOSX/Trap/._b.wav' }, { name: 'Trap/read.txt', text: 'x' }])]);
    expect([paths(found), found.skipped]).toEqual([['Trap/Kicks/a.wav', 'Trap/b.wav'], { '.txt': 1 }]);
    expect(await Promise.all(found.items.map(textOf))).toEqual(['first'.repeat(50), 'second']);
    expect(found.items.map((i) => i.size)).toEqual([250, 6]);
    expect(await found.items[0].open()).toMatchObject({ name: 'a.wav' });
  });

  it('with several things at the top goes into a folder of its own name', async () => {
    expect(paths(await fromFiles([zip([{ name: 'a.wav' }, { name: 'Kicks/b.wav' }], 'My Pack.ZIP')]))).toEqual(['My Pack/a.wav', 'My Pack/Kicks/b.wav']);
  });

  it('reads names of old and of careless programs', async () => {
    const found = await listZip(zip([{ name: 'Kicks\\a.wav' }, { raw: Uint8Array.from([0xd6, 0x7a, 0x2e, 0x77, 0x61, 0x76]), flags: 0 }, { name: '../../up.wav' }, { name: 'Çan.wav', flags: 0 }]));
    expect(found.map((f) => f.path)).toEqual([['Kicks', 'a.wav'], ['Öz.wav'], ['up.wav'], ['Çan.wav']]);
  });

  it('that cannot be used is named as a whole, or each sound that is locked', async () => {
    const [broken, locked] = [await fromFiles([file('bad.zip', 'no zip at all')]), await fromFiles([zip([{ name: 'P/a.wav', flags: 0x801 }])])];
    expect(broken.items.map((i) => [i.name, i.refused])).toEqual([['bad.zip', 'zip']]);
    expect(locked.items.map((i) => [i.name, i.refused])).toEqual([['a.wav', 'locked']]);
  });

  it('cannot smuggle in more than it said', async () => {
    const [entryOf] = await listZip(zip([{ name: 'bomb.wav', text: 'x'.repeat(1e6), size: 10 }]));
    await expect(entryOf.open()).rejects.toThrow();
  });

  it('dropped on the rack stays one file: nobody wants a hundred channels', () => {
    expect(asTheyAre([zip([{ name: 'a.wav' }])]).items.map((i) => i.name)).toEqual(['Pack.zip']);
  });
});
