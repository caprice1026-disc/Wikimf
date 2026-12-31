import { createContext, useContext, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ApiError, mutate, request, setCsrfToken } from './api';
import { validTimezone } from './format';
import { useResource } from './hooks';
import { privacyPatch, type Changes } from './privacySettings';
import type { User, Privacy } from './types';

type PendingPrivacy = { owner: User; changes: Changes; reason: 'unknown' | 'conflict' };

export function useSession() {
  const { pathname } = useLocation();
  const needsAuth = pathname !== '/' && !pathname.startsWith('/u/');
  const user = useResource<User>(needsAuth ? '/me' : null);
  const privacy = useResource<Privacy>(user.data && pathname !== '/login' ? '/me/privacy' : null);
  const [savingPrivacy, setSavingPrivacy] = useState(false);
  // Never carry unresolved choices into a refreshed session or another account.
  const [pending, setPending] = useState<PendingPrivacy>();
  const unconfirmed = pending?.owner === user.data ? pending : undefined;
  const displayName = user.data?.display_name ?? '';
  const collectionEnabled = unconfirmed?.changes.collection_enabled !== undefined
    ? undefined : privacy.data?.collection_enabled ?? user.data?.collection_enabled;

  function refresh() {
    setPending(undefined);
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

  async function checkSession() {
    const current = await request<User>('/me');
    if (current.user_id !== user.data?.user_id || current.csrf_token !== user.data.csrf_token) {
      refresh();
      throw new ApiError(403, 'session_changed');
    }
  }

  // Reconcile only on request. Neither reconnecting nor reauthentication writes a draft.
  async function checkPrivacy() {
    setSavingPrivacy(true);
    try {
      const latest = await request<Privacy>('/me/privacy?confirm=true');
      await checkSession();
      privacy.replace(latest);
      setPending(undefined);
      return latest;
    } finally {
      setSavingPrivacy(false);
    }
  }

  function revisePending(changes: Changes) {
    if (unconfirmed) setPending({ ...unconfirmed, changes });
  }

  async function savePrivacy(changes: Changes, draft: Privacy) {
    const owner = user.data;
    if (!owner) throw new ApiError(401, 'session_expired');
    setSavingPrivacy(true);
    try {
      if (unconfirmed) await checkSession();
      const saved = await mutate<Privacy>('/me/privacy', 'PATCH', privacyPatch(changes, draft));
      privacy.replace(saved);
      setPending(undefined);
      return saved;
    } catch (error) {
      // A connection loss or gateway failure can occur after the commit.
      if (error instanceof ApiError && error.status === 409 && error.code === 'visibility_conflict') {
        setPending({ owner, changes, reason: 'conflict' });
      } else if (!(error instanceof ApiError) || error.status >= 500 || error.status === 408) {
        setPending({ owner, changes: unconfirmed?.changes ?? changes, reason: 'unknown' });
      }
      throw error;
    } finally {
      setSavingPrivacy(false);
    }
  }

  return {
    user, privacy, refresh, displayName, collectionEnabled,
    savePrivacy, savingPrivacy, unconfirmed, revisePending, checkPrivacy,
  };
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
