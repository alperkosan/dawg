import { describe, expect, it, vi } from 'vitest';
import { createPreviewUpdater } from '@/lib/project/previewUpdater';

const settle = () => new Promise((r) => setTimeout(r, 0));
function setup({ playing = false } = {}) {
  let resume = () => {};
  const renders = [];
  const deps = {
    whenStopped: vi.fn(() => (playing ? new Promise((r) => { resume = r; }) : Promise.resolve())),
    render: vi.fn(() => new Promise((resolve, reject) => renders.push({ resolve, reject }))),
    upload: vi.fn(async () => {}),
    onState: vi.fn(),
  };
  return { deps, renders, stopMusic: () => resume(), updater: createPreviewUpdater(deps) };
}

describe('the published audio after a save', () => {
  it('is rendered again and sent', async () => {
    const { deps, renders, updater } = setup();
    updater.request('p1');
    await settle();
    renders[0].resolve({ file: 'wav', duration: 12 });
    await settle();
    expect(deps.upload).toHaveBeenCalledWith('p1', { file: 'wav', duration: 12 });
    expect(deps.onState.mock.calls.map(([s]) => s)).toEqual(['updating', 'done']);
  });

  it('waits until the music stops, so the render cannot disturb it', async () => {
    const { deps, stopMusic, updater } = setup({ playing: true });
    updater.request('p1');
    await settle();
    expect(deps.render).not.toHaveBeenCalled();
    stopMusic();
    await settle();
    expect(deps.render).toHaveBeenCalledTimes(1);
  });

  it('is only sent for the newest save', async () => {
    const { deps, renders, updater } = setup();
    updater.request('p1');
    await settle();
    updater.request('p1');
    await settle();
    expect(deps.render).toHaveBeenCalledTimes(1); // one at a time
    renders[0].resolve({ file: 'old', duration: 1 });
    await settle();
    expect(deps.upload).not.toHaveBeenCalled();
    renders[1].resolve({ file: 'new', duration: 1 });
    await settle();
    expect(deps.upload.mock.calls).toEqual([['p1', { file: 'new', duration: 1 }]]);
  });

  it('is dropped when another project is opened', async () => {
    const { deps, renders, updater } = setup();
    updater.request('p1');
    await settle();
    updater.cancel();
    renders[0].resolve({ file: 'mixed', duration: 1 });
    await settle();
    expect(deps.upload).not.toHaveBeenCalled();
  });

  it('reports a failure and works again after it', async () => {
    const { deps, renders, updater } = setup();
    updater.request('p1');
    await settle();
    renders[0].reject(new Error('no memory'));
    await settle();
    expect(deps.onState).toHaveBeenLastCalledWith('failed', expect.any(Error));
    updater.request('p1');
    await settle();
    expect(deps.render).toHaveBeenCalledTimes(2);
  });
});
