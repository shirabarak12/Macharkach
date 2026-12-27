import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/app/auth-context';
import { useToast } from '@/components/ui/toast';
import { api, ApiError } from '@/lib/api';
import { newOperationId } from '@/lib/operation-id';
import { queryKeys } from '@/lib/query-keys';
import type { Task } from '@/lib/types';
import type { Suggestions, Target } from '@shared/postpone';

const useUserId = () => useAuth().session?.user.id ?? '';

/** The chosen tasks as they are now. One that was deleted meanwhile is left out. */
export function useTasksById(ids: string[]) {
  const userId = useUserId();
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: [...queryKeys.task(userId, id), 'postpone'],
      enabled: Boolean(userId),
      queryFn: () =>
        api<Task>('GET', `/tasks/${encodeURIComponent(id)}`).catch((err: unknown) => {
          if (err instanceof ApiError && err.status === 404) return null;
          throw err;
        }),
    })),
    combine: (all) => ({
      isPending: all.some((q) => q.isPending),
      isError: all.some((q) => q.isError),
      data: all.flatMap((q) => q.data ?? []),
      refetch: () => all.forEach((q) => void q.refetch()),
    }),
  });
}

export const postponedToday = async () => (await api<{ count: number }>('GET', '/postpone/today')).count;

export function usePostponeMutations() {
  const qc = useQueryClient();
  const userId = useUserId();
  const toast = useToast();
  const refresh = () => qc.invalidateQueries({ queryKey: queryKeys.tasks(userId) });
  const suggest = useMutation({ mutationFn: (taskIds: string[]) => api<Suggestions>('POST', '/postpone/suggest', { taskIds }) });
  // The answers are here and not where it is called: by then the screen it was called from is closed.
  const undo = useMutation({
    mutationFn: (operationId: string) => api('POST', '/postpone/undo', { operationId }),
    onSuccess: () => toast.show({ text: 'הדחייה בוטלה, והכול חזר למקום.' }),
    onError: (e) =>
      toast.show({
        text: e instanceof ApiError && e.code === 'MK409' ? 'אחת המשימות השתנתה בינתיים, ולכן אי אפשר לבטל.' : 'לא הצלחנו לבטל. אפשר לשנות את התאריך במשימה עצמה.',
      }),
    onSettled: refresh,
  });
  const move = useMutation({
    mutationFn: async (items: Array<Target & { taskId: string; version: number }>) => {
      const operationId = newOperationId();
      await api('POST', '/postpone', { items, operationId });
      return operationId;
    },
    onSuccess: (operationId, items) =>
      toast.show({
        text: items.length === 1 ? 'המשימה עברה.' : `${items.length} משימות עברו.`,
        actionLabel: 'ביטול',
        onAction: () => undo.mutate(operationId),
      }),
    onSettled: refresh,
  });
  return { suggest, move };
}

export function useCopyDay() {
  const qc = useQueryClient();
  const userId = useUserId();
  return useMutation({
    mutationFn: (input: { taskIds: string[]; day: string; keepHours: boolean }) => api('POST', '/days/copy', { ...input, operationId: newOperationId() }),
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.tasks(userId) }),
  });
}
