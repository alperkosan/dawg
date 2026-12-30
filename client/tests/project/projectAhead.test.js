import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiClient } from '@/services/api';
import { projectService } from '@/services/projectService';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';

const project = (id) => ({ project: { id, title: id, projectData: { bpm: 90 } } });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(ProjectSerializer, 'openInStudio').mockResolvedValue();
  vi.spyOn(apiClient, 'getProject').mockImplementation(async (id) => project(id));
  vi.spyOn(projectService, 'listProjects').mockResolvedValue({ projects: [{ id: 'recent' }] });
});
afterEach(() => {
  vi.advanceTimersByTime(120_000); // nothing left over for the next test
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('opens what was asked for at the door, once', async () => {
  projectService.prepareProject('a');
  projectService.prepareProject('a'); // the pointer came over the door again
  expect((await projectService.loadProject('a')).id).toBe('a');
  expect(apiClient.getProject).toHaveBeenCalledTimes(1);
  await projectService.loadProject('a');
  expect(apiClient.getProject).toHaveBeenCalledTimes(2); // later it is a new question
});

it('does the same for the most recent project', async () => {
  projectService.prepareProject();
  expect((await projectService.loadOrCreateFirstProject()).id).toBe('recent');
  expect(projectService.listProjects).toHaveBeenCalledTimes(1);
  expect(apiClient.getProject).toHaveBeenCalledTimes(1);
});

it('asks again for another project, after a minute, and when it failed at the door', async () => {
  projectService.prepareProject('a');
  expect((await projectService.loadProject('b')).id).toBe('b');

  projectService.prepareProject('a');
  vi.advanceTimersByTime(61_000);
  apiClient.getProject.mockClear();
  await projectService.loadProject('a');
  expect(apiClient.getProject).toHaveBeenCalledTimes(1);

  apiClient.getProject.mockRejectedValueOnce(new Error('offline'));
  projectService.prepareProject('c');
  expect((await projectService.loadProject('c')).id).toBe('c');
});
