import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMediaPlayer, resetMediaPlayer } from '@/lib/media/MediaPlayer';

class FakeAudio extends EventTarget {
  src = '';
  currentTime = 0;
  duration = 5;
  load() { setTimeout(() => this.dispatchEvent(new Event('loadedmetadata'))); }
  pause() {}
  play() { this.dispatchEvent(new Event('play')); return Promise.resolve(); }
}

describe('MediaPlayer shared by many previews', () => {
  beforeEach(() => vi.stubGlobal('Audio', FakeAudio));
  afterEach(() => { resetMediaPlayer(); vi.unstubAllGlobals(); });

  it('tells the preview that was playing when another one takes over', async () => {
    const player = getMediaPlayer();
    const first = [];
    const second = [];
    player.subscribe('a.wav', (event) => first.push(event));
    player.subscribe('b.wav', (event) => second.push(event));

    await player.toggle('a.wav');
    expect(first.at(-1)).toBe('play');
    await player.toggle('b.wav');
    expect(first.at(-1)).toBe('ended');
    expect(second.at(-1)).toBe('play');
    expect(player.currentUrl).toBe('b.wav');
  });
});
