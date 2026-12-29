import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/app/auth-context';
import { api } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import type { GoogleStatus } from '@shared/google';

/** How often an open app asks for changes that were made in Google. */
const EVERY_MS = 5 * 60_000;

export function useGoogle() {
  const userId = useAuth().session?.user.id ?? '';
  return useQuery({ queryKey: queryKeys.google(userId), enabled: Boolean(userId), queryFn: () => api<GoogleStatus>('GET', '/google') });
}

/** Leaves the app for Google's own screen. The answer comes back to the settings (or to the sign-in screen). */
export function useGoToGoogle(purpose: 'connect' | 'link' | 'login') {
  return useMutation({
    mutationFn: () => api<{ url: string }>('POST', `/google/${purpose}`, {}),
    onSuccess: ({ url }) => window.location.assign(url),
  });
}

export function useRefreshGoogle() {
  const qc = useQueryClient();
  const userId = useAuth().session?.user.id ?? '';
  return useMutation({
    mutationFn: (force: boolean) => api<GoogleStatus & { asked: boolean }>('POST', '/google/refresh', { force }),
    onSuccess: ({ asked, ...status }) => {
      qc.setQueryData(queryKeys.google(userId), status);
      if (asked) void qc.invalidateQueries({ queryKey: queryKeys.tasks(userId) });
    },
  });
}

export function useLeaveGoogle(what: 'disconnect' | 'unlink') {
  const qc = useQueryClient();
  const userId = useAuth().session?.user.id ?? '';
  return useMutation({
    mutationFn: () => api<{ revoked?: boolean }>('POST', `/google/${what}`, {}),
    onSuccess: () =>
      Promise.all([qc.invalidateQueries({ queryKey: queryKeys.google(userId) }), qc.invalidateQueries({ queryKey: queryKeys.tasks(userId) })]),
  });
}

/** Keeps the events up to date while the app is on the screen. The server asks Google at most once in a few minutes. */
export function useGoogleUpdates() {
  const active = useGoogle().data?.calendar?.state === 'active';
  const { mutate } = useRefreshGoogle();
  useEffect(() => {
    if (!active) return;
    const ask = () => {
      if (!document.hidden) mutate(false);
    };
    ask();
    const id = window.setInterval(ask, EVERY_MS);
    document.addEventListener('visibilitychange', ask);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', ask);
    };
  }, [active, mutate]);
}
