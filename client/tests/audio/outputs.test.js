import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// Renders, tests and tools that never play beside the user's mix
const APART = /RenderEngine|layer\/(measure|noteBank)|TimeStretcher|AudioCapabilityDetector|testing|debug|dev\/|Demo|directPlaybackTest|core\/NativeAudioEngine\.js|AudioClipScheduler/;

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name).replaceAll('\\', '/');
  return entry.isDirectory() ? files(path) : /\.jsx?$/.test(path) ? [path] : [];
});

it('sends every sound through speakers(), so the listening volume holds for it', () => {
  const past = files('src').filter((path) => !APART.test(path) && !path.endsWith('audio/speakers.js')
    && /\.connect\([^)]*\.destination\b/.test(readFileSync(path, 'utf8')));
  expect(past).toEqual([]);
});
