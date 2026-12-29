import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/store/useAuthStore';
import { startSessions } from './useSessions';
import { openSessionWorkspace } from './sessionWorkspace';

export function SessionAccount() {
  const navigate = useNavigate();
  const navigation = useRef(navigate);
  navigation.current = navigate;
  const userId = useAuthStore(s => s.isAuthenticated && s.user?.id);
  useEffect(() => {
    if (userId) return startSessions(userId, (...args) => navigation.current(...args));
  }, [userId]);
  return null;
}

export function SessionRuntime({ engineStatus }) {
  const { search } = useLocation();
  const navigate = useNavigate();
  const id = new URLSearchParams(search).get('session');
  const user = useAuthStore(s => s.user?.id);
  useEffect(() => {
    if (!id || !user || engineStatus !== 'ready') return;
    const leave = () => navigate('/media', { replace: true });
    if (!/^[a-f0-9-]{36}$/i.test(id)) return leave();
    // StrictMode mounts twice. Only start requests for the surviving mount.
    let close;
    const timer = setTimeout(() => { close = openSessionWorkspace(id, user, leave); }, 0);
    return () => { clearTimeout(timer); close?.(); };
  }, [engineStatus, id, user, navigate]);
  return null;
}
