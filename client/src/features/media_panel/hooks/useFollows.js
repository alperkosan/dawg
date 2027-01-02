import { create } from 'zustand';
import { useAuthStore } from '@/store/useAuthStore';

/** Whom a member has begun or stopped to follow since the page was opened. One person has a button on each of their songs. */
const useChanges = create(() => ({}));

export function useFollows(userId, initially) {
  const key = `${useAuthStore((s) => s.user?.id)} ${userId}`;
  const changed = useChanges((s) => s[key]);
  return [changed ?? Boolean(initially), (following) => useChanges.setState({ [key]: following })];
}
