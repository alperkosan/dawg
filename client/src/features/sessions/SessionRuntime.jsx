import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/store/useAuthStore';
import { startSessions, useSessions } from './useSessions';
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
    let close, timer;
    const open = () => { close = openSessionWorkspace(id, user, leave); };
    const joinedAt = room => room.members?.find(member => member.id === user)?.joinedAt;
    const stop = useSessions.subscribe(({ session }, { session: previous }) => {
      if (previous?.id !== id || session?.id !== id || session === previous) return;
      if (joinedAt(previous) && joinedAt(previous) !== joinedAt(session)) {
        // A new invitation for the same room needs a new ticket and chat history.
        close?.();
        clearTimeout(timer);
        timer = setTimeout(open, 0);
      }
    });
    timer = setTimeout(open, 0);
    return () => { stop(); clearTimeout(timer); close?.(); };
  }, [engineStatus, id, user, navigate]);
  return null;
}
