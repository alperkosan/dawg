/**
 * Project Service
 * Handles project CRUD operations and serialization
 */

import { apiClient } from './api.js';
import { ProjectSerializer } from '../lib/project/ProjectSerializer.js';
import { soundsOutside } from '../lib/project/projectSounds.js';
import { useAuthStore } from '../store/useAuthStore.js';
import { savesDone } from '../lib/project/pendingSaves.js';
import { lookAhead, takeAhead } from './projectAhead.js';

const MOST_RECENT = 'most recent';
const aheadKey = (projectId) => `${useAuthStore.getState().user?.id}/${projectId || MOST_RECENT}`;

export const projectService = {
  /**
   * Create a new project
   */
  async createProject(projectData, options) {
    try {
      const serialized = await soundsOutside(ProjectSerializer.serialize(projectData));
      
      const response = await apiClient.createProject({
        title: projectData.title || 'Untitled Project',
        description: projectData.description,
        bpm: projectData.bpm || 120,
        keySignature: projectData.keySignature,
        timeSignature: projectData.timeSignature || '4/4',
        projectData: serialized,
        isPublic: projectData.isPublic || false,
        isUnlisted: projectData.isUnlisted || false,
      }, options);

      // ✅ FIX: Backend returns { project: { id, ... } }, extract project object
      const project = response.project || response;
      console.log('✅ Project created:', project.id);
      return project;
    } catch (error) {
      console.error('Failed to create project:', error);
      throw error;
    }
  },

  /** Asks for the project already, for the loadProject or loadOrCreateFirstProject that is about to come. */
  prepareProject(projectId = null) {
    lookAhead(aheadKey(projectId), async () => {
      const id = projectId || (await this._mostRecent())?.id;
      return id ? { id, response: await apiClient.getProject(id, { suppressToasts: true }) } : null;
    });
  },

  /** The user's own: without their id the server also lists everybody's published projects */
  async _mostRecent() {
    const { projects } = await this.listProjects({
      userId: useAuthStore.getState().user?.id,
      sortBy: 'updated_at',
      sortOrder: 'desc',
      limit: 1,
    });
    return projects?.[0];
  },

  /**
   * Load project by ID
   * @param {Function} [options.beforeReplacing] Called when the project has arrived and
   *   the one in the studio is about to be cleared; until then that one is untouched
   */
  async loadProject(projectId, { beforeReplacing, signal, response: known } = {}) {
    try {
      await savesDone();
      signal?.throwIfAborted();
      const response = known || (await takeAhead(aheadKey(projectId)))?.response || await apiClient.getProject(projectId);
      signal?.throwIfAborted();
      
      // Backend returns { project: { projectData, ... } }
      const project = response.project || response;
      let projectData = project.projectData;
      
      // If projectData is a string, parse it
      if (typeof projectData === 'string') {
        try {
          projectData = JSON.parse(projectData);
        } catch (parseError) {
          console.error('Failed to parse projectData:', parseError);
          throw new Error('Invalid project data format');
        }
      }
      
      // If projectData is null or undefined, create empty project template
      if (!projectData || typeof projectData !== 'object' || Object.keys(projectData).length === 0) {
        console.log('📋 Project data is empty, creating empty project template...');
        projectData = ProjectSerializer.createEmptyProjectTemplate();
        console.log('✅ Empty project template created with 4 instruments, 20 mixer channels, and 20 arrangement tracks');
      }
      
      beforeReplacing?.();
      await ProjectSerializer.openInStudio(projectData, { title: project.title });
      signal?.throwIfAborted();
      
      return {
        ...project,
        projectData,
      };
    } catch (error) {
      if (!signal?.aborted && error.name !== 'AbortError') console.error('Failed to load project:', error);
      throw error;
    }
  },

  /**
   * Save/Update project
   */
  async saveProject(projectId, projectData, options, expectedVersion) {
    try {
      const serialized = await soundsOutside(ProjectSerializer.serialize(projectData));
      
      const response = await apiClient.updateProject(projectId, {
        expectedVersion,
        title: projectData.title,
        description: projectData.description,
        bpm: projectData.bpm,
        keySignature: projectData.keySignature,
        timeSignature: projectData.timeSignature,
        projectData: serialized,
      }, options);

      return response;
    } catch (error) {
      console.error('Failed to save project:', error);
      throw error;
    }
  },

  /**
   * Save somebody else's project, with the changes made to it, as the user's own.
   * An earlier remix of the user stays as it is; then this becomes one more project.
   * @returns {Promise<{ id: string, title: string }>}
   */
  async saveAsCopy(projectId, projectData) {
    const { remixProject, isNew } = await apiClient.createRemix(projectId);
    const { id, title } = remixProject;
    if (isNew) {
      const result = await this.saveProject(id, { ...projectData, title }, undefined, remixProject.version);
      return { id, title, version: result.project?.version };
    }
    const copy = await this.createProject({ ...projectData, title });
    return { id: copy.id, title: copy.title, version: copy.version };
  },

  /**
   * List user's projects
   */
  async listProjects(params = {}, options) {
    try {
      return await apiClient.getProjects(params, options);
    } catch (error) {
      console.error('Failed to list projects:', error);
      throw error;
    }
  },

  /** Every project, however many there are: the server hands out a thousand at a time. */
  async listAllProjects(params = {}, options) {
    const projects = [];
    for (let page = 1; ; page++) {
      const answer = await apiClient.getProjects({ ...params, limit: 1000, page }, options);
      projects.push(...(answer.projects || []));
      if (page >= (answer.pagination?.totalPages ?? 1)) return { ...answer, projects };
    }
  },

  /**
   * Delete project
   */
  async deleteProject(projectId) {
    try {
      return await apiClient.deleteProject(projectId);
    } catch (error) {
      console.error('Failed to delete project:', error);
      throw error;
    }
  },

  /**
   * Create a test project for the current user
   */
  async createTestProject() {
    try {
      // Get current state from all stores
      const projectData = ProjectSerializer.serializeCurrentState();
      
      const response = await this.createProject({
        title: 'Test Project',
        description: 'Test project for development',
        ...projectData,
      });

      console.log('✅ Test project created:', response.id);
      return response;
    } catch (error) {
      console.error('Failed to create test project:', error);
      throw error;
    }
  },

  /**
   * Load user's first project or create a new one
   * ✅ FIX: Load first existing project instead of always creating test project
   */
  async loadOrCreateFirstProject({ signal } = {}) {
    try {
      const early = await takeAhead(aheadKey(null));
      signal?.throwIfAborted();
      if (early) return await this.loadProject(early.id, { signal, response: early.response });

      const mostRecent = await this._mostRecent();
      signal?.throwIfAborted();
      if (mostRecent) {
        console.log('📂 Found existing project, loading:', mostRecent.id);
        return await this.loadProject(mostRecent.id, { signal });
      }

      // No projects exist, create new empty project
      console.log('📝 No projects found, creating new project...');
      const { ProjectSerializer } = await import('../lib/project/ProjectSerializer.js');
      signal?.throwIfAborted();
      const emptyTemplate = ProjectSerializer.createEmptyProjectTemplate();
      
      const newProject = await this.createProject({
        title: 'Untitled Project',
        ...emptyTemplate,
      });
      
      console.log('✅ New project created:', newProject.id);
      return await this.loadProject(newProject.id, { signal });
    } catch (error) {
      if (!signal?.aborted && error.name !== 'AbortError') console.error('Failed to load or create first project:', error);
      throw error;
    }
  },
};

