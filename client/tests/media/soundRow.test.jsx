import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { FileTreeNode } from '@/features/file_browser/FileTreeNode';
import { useSoundPreviewStore } from '@/store/useSoundPreviewStore';

const real = useSoundPreviewStore.getState().play;
const play = vi.fn();
const node = { id: 's', type: 'file', name: 'kick.wav', url: 'kick.wav' };
const row = (props) => {
  const view = render(<FileTreeNode node={node} onContextMenu={() => {}} onNodeClick={() => {}} onRenamed={() => {}} {...props} />);
  return view.container.querySelector('.file-node');
};

beforeEach(() => {
  play.mockClear();
  useSoundPreviewStore.setState({ play });
});
afterEach(() => {
  cleanup();
  useSoundPreviewStore.setState({ play: real });
});

it('plays on every press, all of it with Ctrl', () => {
  const sound = row();
  fireEvent.mouseDown(sound);
  fireEvent.click(sound);
  fireEvent.mouseDown(sound);
  fireEvent.click(sound);
  expect(play.mock.calls).toEqual([['kick.wav', { whole: false }], ['kick.wav', { whole: false }]]);
  fireEvent.mouseDown(sound, { ctrlKey: true });
  expect(play).toHaveBeenLastCalledWith('kick.wav', { whole: true });
});

it('stays silent for the right button and while the name is edited', () => {
  fireEvent.mouseDown(row(), { button: 2 });
  cleanup();
  const renaming = row({ renamingId: 's' });
  fireEvent.mouseDown(renaming.querySelector('input'));
  fireEvent.mouseDown(renaming);
  expect(play).not.toHaveBeenCalled();
});
