import { createContext, useContext } from 'react';
import { mutate } from './api';
import type { useResource } from './hooks';
import type { User, Privacy } from './types';

type AuthContextValue = {
  user: ReturnType<typeof useResource<User>>;
  privacy: ReturnType<typeof useResource<Privacy>>;
  refresh: () => void;
};
export const AuthContext = createContext<AuthContextValue | null>(null);
export function useAuth() {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error('Missing AuthContext provider');
  const { privacy, user } = auth;
  const displayName = privacy.data?.display_name ?? user.data?.display_name ?? '';
  async function savePrivacy(changes: Partial<Privacy>) {
    const saved = await mutate<Privacy>('/me/privacy', 'PATCH', changes);
    privacy.replace(saved);
  }
  return { ...auth, displayName, savePrivacy };
}
export function useTimezone() {
  const auth = useAuth();
  return auth.privacy.data?.timezone || auth.user.data?.timezone || 'Asia/Tokyo';
}
