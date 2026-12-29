import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ExportPanel } from '@/components/ExportPanel';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useArrangementWorkspaceStore } from '@/store/useArrangementWorkspaceStore';
import { getAudioExportManager } from '@/lib/audio/AudioExportManager';

vi.mock('@/store/useLocaleStore', () => ({ useLocale: () => ({ locale: 'tr' }) }));
vi.mock('@/components/TimeRangeSelector', () => ({ TimeRangeSelector: () => null }));
vi.mock('@/components/ExportPreview', () => ({ ExportPreview: () => null }));
vi.mock('@/components/ExportHistory', () => ({ ExportHistory: () => null, addToExportHistory: vi.fn() }));
const original = useArrangementStore.getState();
const originalWorkspace = useArrangementWorkspaceStore.getState();

afterEach(() => {
  cleanup();
  useArrangementStore.setState(original, true);
  useArrangementWorkspaceStore.setState(originalWorkspace, true);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function fileOnlyExport() {
  useArrangementWorkspaceStore.setState({
    activeArrangementId: 'current',
    arrangements: {
      current: { id: 'current', name: 'Test/Mix', clips: [] },
      other: { id: 'other', name: 'Other mix' },
    },
  });
  useArrangementStore.setState({ arrangementClips: Array.from({ length: 98 }, (_, i) => ({ id: i })) });
  render(<ExportPanel isOpen onClose={vi.fn()} />);
  fireEvent.change(screen.getByText('Channels', { selector: 'option' }).parentElement, { target: { value: 'arrangement' } });
  await screen.findByText('Test/Mix (Active)');
  fireEvent.click(screen.getByLabelText('Download File'));
  expect(screen.queryByLabelText(/doğrudan diske yaz/)).toBeNull();
  fireEvent.click(screen.getByLabelText('Add to Project'));
  return screen.getByRole('button', { name: 'Export Arrangement' });
}

it('invokes the picker in the click itself and treats cancellation as a no-op before rendering', async () => {
  const save = vi.fn().mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'))
    .mockResolvedValueOnce({ name: 'done.wav' });
  vi.stubGlobal('showSaveFilePicker', save);
  const exportMix = vi.spyOn(getAudioExportManager(), 'exportArrangement').mockResolvedValue({ filename: 'done.wav', size: 1000 });
  const button = await fileOnlyExport();
  fireEvent.click(screen.getByLabelText(/doğrudan diske yaz/));
  fireEvent.click(button);
  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.calls[0][0].suggestedName).toMatch(/^Test_Mix_.*\.wav$/);
  await waitFor(() => expect(button.disabled).toBe(false));
  expect(exportMix).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(exportMix).toHaveBeenCalledOnce());
  expect(exportMix.mock.calls[0][1]).toMatchObject({ wavFileHandle: { name: 'done.wav' }, addToProject: false });
});

it('keeps the ordinary download path when the browser provides no disk writer', async () => {
  vi.stubGlobal('showSaveFilePicker', undefined);
  const exportMix = vi.spyOn(getAudioExportManager(), 'exportArrangement').mockResolvedValue({ filename: 'normal.wav', size: 1000 });
  const button = await fileOnlyExport();
  expect(screen.getByText(/Normal indirme kullanılacak/)).toBeDefined();
  fireEvent.click(button);
  await waitFor(() => expect(exportMix).toHaveBeenCalledOnce());
  expect(exportMix.mock.calls[0][1].wavFileHandle).toBeUndefined();
});


it('reads the live arrangement instead of the empty workspace metadata, including edits while open', async () => {
  await fileOnlyExport();
  expect(screen.getByText('98 klip')).toBeDefined();
  expect(screen.getByText('Other mix').disabled).toBe(true);
  act(() => useArrangementStore.setState({ arrangementClips: [{ id: 'remaining' }] }));
  expect(screen.getByText('1 klip')).toBeDefined();
});
