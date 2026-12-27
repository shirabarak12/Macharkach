import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/app/auth-context';
import { api, ApiError } from '@/lib/api';
import { newOperationId } from '@/lib/operation-id';
import { queryKeys } from '@/lib/query-keys';
import type { AiStatus, Answer, BrainDump } from '@shared/brain-dump';
import type { TaskFields } from '@shared/tasks';

export type DumpSummary = { id: string; body: string; saved: number; total: number; created_at: string };
export type ApprovedItem = { index: number; task: TaskFields } | { index: number; note: string };

const useUserId = () => useAuth().session?.user.id ?? '';

export function useAiStatus() {
  const userId = useUserId();
  return useQuery({ queryKey: queryKeys.aiStatus(userId), enabled: Boolean(userId), queryFn: () => api<AiStatus>('GET', '/ai/status') });
}

export function useDumps() {
  const userId = useUserId();
  return useQuery({
    queryKey: [...queryKeys.dumps(userId), 'list'],
    enabled: Boolean(userId),
    queryFn: () => api<DumpSummary[]>('GET', '/brain-dumps'),
  });
}

export function useDump(id: string) {
  const userId = useUserId();
  return useQuery({
    queryKey: [...queryKeys.dumps(userId), 'one', id],
    enabled: Boolean(userId),
    queryFn: () =>
      api<BrainDump>('GET', `/brain-dumps/${encodeURIComponent(id)}`).catch((err: unknown) => {
        if (err instanceof ApiError && (err.status === 404 || err.status === 400)) return null;
        throw err;
      }),
  });
}

export function useDumpMutations() {
  const qc = useQueryClient();
  const userId = useUserId();
  const refresh = () => qc.invalidateQueries({ queryKey: queryKeys.dumps(userId) });
  const keep = (dump: BrainDump) => qc.setQueryData([...queryKeys.dumps(userId), 'one', dump.id], dump);

  const extract = useMutation({
    mutationFn: ({ signal, ...input }: { body: string; answers: Answer[]; replaces: string | null; signal: AbortSignal }) =>
      api<BrainDump>('POST', '/ai/extract', input, signal),
    onSuccess: (dump) => {
      keep(dump);
      void refresh();
    },
  });
  const approve = useMutation({
    mutationFn: ({ id, items }: { id: string; items: ApprovedItem[] }) =>
      api<BrainDump>('POST', `/brain-dumps/${id}/approve`, { items, operationId: newOperationId() }),
    onSuccess: keep,
    onSettled: () =>
      Promise.all([refresh(), qc.invalidateQueries({ queryKey: queryKeys.tasks(userId) }), qc.invalidateQueries({ queryKey: queryKeys.notes(userId) })]),
  });
  /** null = the whole history. */
  const remove = useMutation({
    mutationFn: (id: string | null) => api('DELETE', id ? `/brain-dumps/${id}` : '/brain-dumps'),
    onSettled: refresh,
  });
  return { extract, approve, remove };
}
