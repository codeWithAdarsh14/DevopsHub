import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { projectsApi } from '../services/apiClient';

export function useSelectedProject() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const urlProjectId = searchParams.get('projectId') || '';

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await projectsApi.list();
      const list = res?.data?.projects || [];
      setProjects(list);
      if (list.length > 0 && !list.some((p) => p.id === urlProjectId)) {
        const next = new URLSearchParams(searchParams);
        next.set('projectId', list[0].id);
        setSearchParams(next, { replace: true });
      }
    } catch (err) {
      setError(err?.message || 'Unable to load projects.');
    } finally {
      setLoading(false);
    }
  }, [urlProjectId, searchParams, setSearchParams]);

  useEffect(() => {
    loadProjects();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setProjectId = useCallback(
    (id) => {
      const next = new URLSearchParams(searchParams);
      if (id) next.set('projectId', id);
      else next.delete('projectId');
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === urlProjectId) || projects[0] || null,
    [projects, urlProjectId]
  );

  const myRole = selectedProject?.myRole || null;
  const canMember =
    myRole === 'MEMBER' || myRole === 'ADMIN' || myRole === 'OWNER';
  const canAdmin = myRole === 'ADMIN' || myRole === 'OWNER';
  const isOwner = myRole === 'OWNER';

  return {
    projects,
    projectId: selectedProject?.id || '',
    setProjectId,
    selectedProject,
    myRole,
    canMember,
    canAdmin,
    isOwner,
    loading,
    error,
    reloadProjects: loadProjects,
  };
}
