import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/app/auth-context';
import { useToast } from '@/components/ui/toast';
import { useGroups } from '@/features/groups/api';
import { api } from '@/lib/api';
import { env } from '@/lib/env';
import { queryKeys } from '@/lib/query-keys';
import { updateText } from '@shared/groups';
import { useUpdates } from './api';

const ASK_EVERY_MS = 20_000;

/**
 * Keeps the groups up to date while the screen is visible. On this computer the server tells the browser at once;
 * on the internet there is no server that is always on, so the browser asks every 20 seconds (architecture §12).
 */
export function useLive() {
  const qc = useQueryClient();
  const userId = useAuth().session?.user.id ?? '';
  const inGroup = Boolean(useGroups().data?.length);
  useNewUpdateToast();

  useEffect(() => {
    if (!userId || !inGroup) return;
    let source: EventSource | null = null;
    let timer: number | undefined;
    let stamp: string | null = null;
    const refresh = () => {
      for (const queryKey of [queryKeys.groups(userId), queryKeys.tasks(userId)]) void qc.invalidateQueries({ queryKey });
    };
    const ask = async () => {
      const next = await api<{ stamp: string }>('GET', '/live/stamp').then((r) => r.stamp, () => stamp);
      if (stamp !== null && next !== stamp) refresh();
      stamp = next;
    };
    const stop = () => {
      source?.close();
      source = null;
      window.clearInterval(timer);
    };
    const start = (again: boolean) => {
      stop();
      if (document.hidden) return;
      if (env.online) {
        void ask();
        timer = window.setInterval(() => void ask(), ASK_EVERY_MS);
        return;
      }
      source = new EventSource('/api/live');
      let missed = again;
      source.onopen = () => {
        if (missed) refresh();
        missed = true; // the next time it opens, it was closed in between
      };
      source.onmessage = refresh;
    };
    const onVisible = () => start(true);
    start(false);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [qc, userId, inGroup]);
}

/** A short message when something new arrives while the app is open. */
function useNewUpdateToast() {
  const all = useUpdates().data;
  const toast = useToast();
  const navigate = useNavigate();
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!all) return;
    const updates = all.filter((u) => u.kind !== 'reminder'); // a reminder has a place of its own
    const fresh = known.current ? updates.filter((u) => !u.read_at && !known.current?.has(u.id)) : [];
    known.current = new Set(updates.map((u) => u.id));
    if (fresh[0]) toast.show({ text: updateText(fresh[0]), actionLabel: 'לעדכונים', onAction: () => void navigate('/updates') });
  }, [all, toast, navigate]);
}
