import { createContext, useContext, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { mutate, setCsrfToken } from './api';
import { validTimezone } from './format';
import { useResource } from './hooks';
import type { User, Privacy } from './types';

export function useSession() {
  const { pathname } = useLocation();
  const needsAuth = pathname !== '/' && !pathname.startsWith('/u/');
  const user = useResource<User>(needsAuth ? '/me' : null);
  const privacy = useResource<Privacy>(user.data && pathname !== '/login' ? '/me/privacy' : null);
  const [savingPrivacy, setSavingPrivacy] = useState(false);
  const displayName = privacy.data?.display_name ?? user.data?.display_name ?? '';
  const collectionEnabled = privacy.data?.collection_enabled ?? user.data?.collection_enabled;

  function refresh() {
    user.reload();
    privacy.reload();
  }
  useEffect(() => {
    setCsrfToken(user.data?.csrf_token || '');
  }, [user.data]);
  useEffect(() => {
    const expired = () => {
      setCsrfToken('');
      refresh();
    };
    window.addEventListener('wikimf:auth-expired', expired);
    return () => window.removeEventListener('wikimf:auth-expired', expired);
  }, []);

  // Both forms write the same profile, even if the reader switches tabs mid-save.
  async function savePrivacy(changes: Partial<Privacy>) {
    setSavingPrivacy(true);
    try {
      const saved = await mutate<Privacy>('/me/privacy', 'PATCH', changes);
      privacy.replace(saved);
    } finally {
      setSavingPrivacy(false);
    }
  }

  return { user, privacy, refresh, displayName, collectionEnabled, savePrivacy, savingPrivacy };
}

export const AuthContext = createContext<ReturnType<typeof useSession> | null>(null);

export function useAuth() {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error('Missing AuthContext provider');
  return auth;
}

export function useTimezone() {
  const { privacy, user } = useAuth();
  return validTimezone(privacy.data?.timezone ?? user.data?.timezone ?? null, 'Asia/Tokyo');
}
