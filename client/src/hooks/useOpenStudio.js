import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

/** As a project id: a new, empty project */
export const NEW_PROJECT = 'new';

/**
 * Goes straight into the studio. The click that asked for it also lets the browser start
 * the audio, so the screen in front of the studio has nothing left to ask. That only
 * works without reloading the page: a new page has not been clicked yet.
 */
export function useOpenStudio() {
  const navigate = useNavigate();
  const inStudio = useLocation().pathname === '/daw';
  return useCallback((projectId) => {
    if (!inStudio) sessionStorage.setItem('daw-auto-start', 'true');
    navigate(projectId ? `/daw?project=${projectId}` : '/daw');
  }, [inStudio, navigate]);
}
