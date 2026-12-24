import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/services/api.js';
import { projectService } from '@/services/projectService';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { useAuthStore } from '@/store/useAuthStore';

beforeEach(() => {
  useAuthStore.setState({ user: { id: 'me' } });
  vi.spyOn(ProjectSerializer, 'clearAll').mockResolvedValue();
  vi.spyOn(ProjectSerializer, 'deserialize').mockResolvedValue();
});
afterEach(() => { vi.restoreAllMocks(); useAuthStore.setState({ user: null }); });

describe('opening the studio without a project', () => {
  it('asks only for the member\'s own projects', async () => {
    // Like the server: without a userId it answers with everybody's public projects too
    const all = [{ id: 'theirs', userId: 'other' }, { id: 'mine', userId: 'me' }];
    vi.spyOn(apiClient, 'getProjects').mockImplementation(async ({ userId }) => ({ projects: all.filter((p) => !userId || p.userId === userId) }));
    vi.spyOn(apiClient, 'getProject').mockImplementation(async (id) => ({ project: { id, projectData: { x: 1 } } }));
    expect((await projectService.loadOrCreateFirstProject()).id).toBe('mine');
  });
});

describe('saving somebody else\'s project', () => {
  const song = { title: 'Gece', bpm: 110, metadata: {}, instruments: [] };

  it('puts the changes into a new remix of the member', async () => {
    vi.spyOn(apiClient, 'createRemix').mockResolvedValue({ remixProject: { id: 'r1', title: 'Gece (Remix)' }, isNew: true });
    const update = vi.spyOn(apiClient, 'updateProject').mockResolvedValue({});
    const copy = await projectService.saveAsCopy('theirs', song);
    expect(copy).toEqual({ id: 'r1', title: 'Gece (Remix)' });
    expect(update.mock.calls).toEqual([['r1', expect.objectContaining({ title: 'Gece (Remix)', bpm: 110 }), undefined]]);
  });

  it('never writes over a remix the member already has', async () => {
    vi.spyOn(apiClient, 'createRemix').mockResolvedValue({ remixProject: { id: 'old', title: 'Gece (Remix)' }, isNew: false });
    const update = vi.spyOn(apiClient, 'updateProject').mockResolvedValue({});
    const create = vi.spyOn(apiClient, 'createProject').mockImplementation(async (p) => ({ project: { id: 'new', title: p.title } }));
    expect(await projectService.saveAsCopy('theirs', song)).toEqual({ id: 'new', title: 'Gece (Remix)' });
    expect(update).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
  });
});
