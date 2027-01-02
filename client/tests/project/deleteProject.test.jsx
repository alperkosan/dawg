import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/services/api.js';
import { uiUpdateManager } from '@/lib/core/UIUpdateManager';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { useProjectManager } from '@/hooks/useProjectManager';
import ProjectSelector from '@/components/common/ProjectSelector';
import ConfirmationModal from '@/components/common/ConfirmationModal';
import { useAuthStore } from '@/store/useAuthStore';
import { useArrangementStore } from '@/store/useArrangementStore';
import { useLocaleStore } from '@/store/useLocaleStore';

vi.mock('@/providers/ToastProvider', () => ({ useToast: () => ({ showToast: () => {} }) }));

afterAll(() => uiUpdateManager.stop());

const HALF_MINUTE = 30_000;
let projects; // what the server has
let sent; // the ids of every save that reached it
let remove; // lets a test hold the delete back or make it fail

const write = (pitch) => useArrangementStore.setState({
  patterns: { 'pattern-1': { id: 'pattern-1', name: 'P', data: { kick: [{ id: 'n', pitch }] }, settings: { length: 64 } } },
});
const wait = async (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const edit = async (pitch) => {
  await act(async () => { window.dispatchEvent(new Event('pointerdown')); write(pitch); window.dispatchEvent(new Event('pointerup')); });
  await wait(1500);
};

async function openStudio() {
  const wrapper = ({ children }) => <MemoryRouter initialEntries={['/daw?project=p1']}>{children}</MemoryRouter>;
  const studio = renderHook(() => useProjectManager('ready', () => {}), { wrapper });
  await wait(50);
  expect(studio.result.current.currentProjectId).toBe('p1');
  return studio;
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  projects = [
    { id: 'p1', title: 'Gece', userId: 'me', isPublic: true, canEdit: true, projectData: { x: 1 } },
    { id: 'p2', title: 'Sabah', userId: 'me', isPublic: false, canEdit: true, projectData: { x: 2 } },
  ];
  sent = [];
  remove = async () => {};
  useAuthStore.setState({ user: { id: 'me' }, isAuthenticated: true, isGuest: false });
  useLocaleStore.setState({ locale: 'en' });
  vi.spyOn(ProjectSerializer, 'clearAll').mockImplementation(async () => write('empty'));
  vi.spyOn(ProjectSerializer, 'deserialize').mockImplementation(async () => write('C4'));
  vi.spyOn(apiClient, 'getProject').mockImplementation(async (id) => ({ project: projects.find((p) => p.id === id) }));
  vi.spyOn(apiClient, 'getProjects').mockImplementation(async () => ({ projects: [...projects] }));
  vi.spyOn(apiClient, 'updateProject').mockImplementation(async (id) => { sent.push(id); return { project: {} }; });
  vi.spyOn(apiClient, 'deleteProject').mockImplementation(async (id) => {
    await remove();
    projects = projects.filter((p) => p.id !== id);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  useAuthStore.setState({ user: null, isAuthenticated: false });
});

describe('deleting a project in the studio', () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it('saves nothing of the deleted open project and goes on with another one', async () => {
    const { result } = await openStudio();
    await edit('D4');
    let release;
    remove = () => new Promise((resolve) => { release = resolve; });
    let deleting;
    await act(async () => { deleting = result.current.handleDeleteProject('p1'); await vi.advanceTimersByTimeAsync(10); });
    await wait(HALF_MINUTE); // the autosave comes while the delete is on its way
    await act(async () => { release(); await deleting; });
    await wait(2 * HALF_MINUTE);
    expect(sent).toEqual([]);
    expect(result.current.currentProjectId).toBe('p2');
    expect(result.current.saveStatus).toBe('saved');
  });

  it('lets a save under way arrive first', async () => {
    const { result } = await openStudio();
    let release;
    apiClient.updateProject.mockImplementation((id) => new Promise((resolve) => { release = () => { sent.push(id); resolve({}); }; }));
    await edit('D4');
    let deleting;
    await act(async () => { result.current.handleSave(); deleting = result.current.handleDeleteProject('p1'); await vi.advanceTimersByTimeAsync(10); });
    expect(apiClient.deleteProject).not.toHaveBeenCalled();
    await act(async () => { release(); await deleting; });
    expect(sent).toEqual(['p1']);
    expect(apiClient.deleteProject).toHaveBeenCalled();
  });

  it('keeps the open project and what is unsaved when the delete fails', async () => {
    const { result } = await openStudio();
    await edit('D4');
    remove = async () => { throw new Error('no connection'); };
    await act(async () => { await expect(result.current.handleDeleteProject('p1')).rejects.toThrow(); });
    expect(result.current.currentProjectId).toBe('p1');
    expect(result.current.saveStatus).toBe('unsaved');
    await wait(HALF_MINUTE);
    expect(sent).toEqual(['p1']);
  });

  it('leaves the open project alone when another one is deleted', async () => {
    const { result } = await openStudio();
    await edit('D4');
    apiClient.getProject.mockClear();
    await act(async () => { await result.current.handleDeleteProject('p2'); });
    expect(apiClient.getProject).not.toHaveBeenCalled();
    expect(result.current.currentProjectId).toBe('p1');
    expect(result.current.saveStatus).toBe('unsaved');
    await wait(HALF_MINUTE);
    expect(sent).toEqual(['p1']);
  });
});

it('a project that is taken back from the trash and opened again is saved again', async () => {
  vi.useFakeTimers();
  const { result } = await openStudio();
  const [gece] = projects;
  await act(async () => { await result.current.handleDeleteProject('p1'); });
  projects.push(gece);
  await act(async () => { await result.current.handleProjectSelect('p1'); });
  await edit('E4');
  await wait(HALF_MINUTE);
  expect(sent).toEqual(['p1']);
});

describe('the project list', () => {
  const openMenu = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Projects' })); });
  const press = (name) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });

  it('asks before it deletes, and cancel deletes nothing', async () => {
    const onDelete = vi.fn(async () => {});
    render(<ProjectSelector currentProjectId="p1" title="Gece" onDeleteProject={onDelete} />);
    await openMenu();
    await press('Delete project: Gece');
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain('“Gece” moves to Deleted');
    expect(dialog.textContent).toContain('disappears from Media');
    expect(dialog.textContent).toContain('goes on with another one');
    expect(document.activeElement.textContent).toBe('Cancel');
    await press('Cancel');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onDelete).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Projects' }));
  });

  it('keeps the project and the dialog after a failure, and deletes once', async () => {
    let fail;
    const onDelete = vi.fn(() => new Promise((resolve, reject) => { fail = reject; }));
    render(<ProjectSelector currentProjectId="p1" title="Gece" onDeleteProject={onDelete} />);
    await openMenu();
    await press('Delete project: Sabah');
    await press('Delete');
    await press('Delete');
    expect(onDelete.mock.calls).toEqual([['p2']]);
    expect(screen.getByRole('alertdialog').textContent).toContain('Deleting…');
    await act(async () => { fail(new Error('no connection')); });
    expect(screen.getByRole('alertdialog').textContent).toContain('It could not be deleted');
    onDelete.mockImplementation(async () => {});
    apiClient.getProjects.mockImplementation(() => new Promise(() => {}));
    await press('Delete');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await openMenu();
    expect(screen.queryByText('Sabah')).toBeNull();
    expect(screen.getByText('Gece', { selector: '.header-menu__row span' })).toBeTruthy();
  });
});

it('Escape cancels the dialog and goes no further', () => {
  const cancel = vi.fn();
  const behind = vi.fn();
  window.addEventListener('keydown', behind);
  render(<ConfirmationModal isOpen variant="danger" onCancel={cancel} onConfirm={() => {}} />);
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  window.removeEventListener('keydown', behind);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(behind).not.toHaveBeenCalled();
});
