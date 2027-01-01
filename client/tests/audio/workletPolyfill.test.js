import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

const folder = resolve('public/worklets');

// The modules are fetched at the same time. One that waits for another to have brought TextDecoder fails on a slow line
it('every worklet that needs a TextDecoder brings it, before anything else', () => {
  const needy = readdirSync(folder).filter((name) => name.endsWith('.js') && name !== 'text-encoder-polyfill.js')
    .map((name) => [name, readFileSync(resolve(folder, name), 'utf8')]).filter(([, text]) => /new TextDecoder|from '[^']*dawg_audio_dsp\.js'/.test(text));
  expect(needy.length).toBeGreaterThan(2);
  for (const [name, text] of needy) expect([name, text.match(/^import .*$/m)?.[0]]).toEqual([name, expect.stringContaining('./text-encoder-polyfill.js')]);
});
