// Credits come from the project record, never from the uploaded DAW document.
export const collaboratorHandles = project =>
  (project.collaborators || []).map(({ username }) => '@' + username).join(' ');

export function matchesCollaborator(project, query) {
  return project.collaborators?.some(({ username, displayName }) =>
    [`@${username}`, displayName].some(name => name?.toLowerCase().includes(query)));
}
