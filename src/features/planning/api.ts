import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/app/auth-context';
import { api } from '@/lib/api';
import { newOperationId } from '@/lib/operation-id';
import { queryKeys } from '@/lib/query-keys';
import type { Task } from '@/lib/types';
import type { ChosenItem, Plan, Steps, Window } from '@shared/planning';

/** The open proposal of a day, and the tasks in it as they are now. */
export type PlanBundle = { plan: Plan | null; tasks: Task[] };

const useUserId = () => useAuth().session?.user.id ?? '';

export function useTop() {
  const userId = useUserId();
  return useQuery({ queryKey: queryKeys.top(userId), enabled: Boolean(userId), queryFn: () => api<Array<{ task: Task; reason: string }>>('GET', '/top') });
}

export function usePlan(day: string) {
  const userId = useUserId();
  return useQuery({ queryKey: queryKeys.plan(userId, day), enabled: Boolean(userId), queryFn: () => api<PlanBundle>('GET', `/plans?day=${day}`) });
}

/** Asked once when home opens. The server decides if there is one, and makes it at most once a day. */
export function useMorning(day: string, enabled: boolean) {
  const userId = useUserId();
  return useQuery({
    queryKey: queryKeys.morning(userId, day),
    enabled: Boolean(userId) && enabled,
    retry: false,
    queryFn: () => api<PlanBundle | null>('POST', '/plans/morning'),
  });
}

export function usePlanMutations(day: string) {
  const qc = useQueryClient();
  const userId = useUserId();
  const refresh = () => qc.invalidateQueries({ queryKey: queryKeys.tasks(userId) });
  const ask = useMutation({
    mutationFn: ({ window, signal }: { window: Window | null; signal: AbortSignal }) => api<PlanBundle>('POST', '/plans', { day, window }, signal),
    onSuccess: (bundle) => {
      qc.setQueryData(queryKeys.plan(userId, day), bundle);
      void qc.invalidateQueries({ queryKey: queryKeys.morning(userId, day) });
    },
  });
  const approve = useMutation({
    mutationFn: ({ id, items }: { id: string; items: ChosenItem[] }) => api('POST', `/plans/${id}/approve`, { items, operationId: newOperationId() }),
    onSettled: refresh, // also after a refusal: the screen shows what changed
  });
  const reject = useMutation({ mutationFn: (id: string) => api('POST', `/plans/${id}/reject`), onSettled: refresh });
  return { ask, approve, reject };
}

export function useStepsMutations(task: Task) {
  const qc = useQueryClient();
  const userId = useUserId();
  const ask = useMutation({ mutationFn: (signal: AbortSignal) => api<Steps>('POST', `/tasks/${task.id}/steps/ask`, undefined, signal) });
  const add = useMutation({
    mutationFn: (input: { titles: string[]; minutes: number | null }) =>
      api('POST', `/tasks/${task.id}/steps`, { ...input, expectedVersion: task.version, operationId: newOperationId() }),
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.tasks(userId) }),
  });
  return { ask, add };
}
