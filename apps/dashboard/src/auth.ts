import { createContext, useContext } from 'react';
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
  return auth;
}
export function useTimezone() {
  const auth = useAuth();
  return auth.privacy.data?.timezone || auth.user.data?.timezone || 'Asia/Tokyo';
}
