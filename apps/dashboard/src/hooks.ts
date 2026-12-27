import { useEffect, useState } from 'react';
import { request } from './api';

type ResourceResult<T> = { path: string; revision: number; data?: T; error?: unknown };

export function useResource<T>(path: string | null) {
  const [result, setResult] = useState<ResourceResult<T>>();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!path) {
      setResult(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    request<T>(path, { signal }).then(
      (data) => {
        if (!signal.aborted) setResult({ path, revision, data });
      },
      (error) => {
        if (!signal.aborted) setResult({ path, revision, error });
      }
    );
    return () => controller.abort();
  }, [path, revision]);

  // A new filter must never be paired with the previous request's data.
  const current = result?.path === path && result.revision === revision ? result : undefined;
  return {
    data: current?.data,
    error: current?.error,
    loading: path !== null && !current,
    // Accept a full mutation response only for the resource still on screen.
    replace: (data: T) => {
      setResult((previous) =>
        previous && previous.path === path && previous.revision === revision
          ? { path, revision, data }
          : previous
      );
    },
    reload: () => setRevision((value) => value + 1),
  };
}

export function useMutation() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [notice, setNotice] = useState('');
  function clear() {
    setError(undefined);
    setNotice('');
  }
  async function run(action: () => Promise<unknown>, success: string = '') {
    setBusy(true);
    clear();
    try {
      await action();
      setNotice(success);
      return true;
    } catch (value) {
      setError(value);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, notice, run, clear };
}
