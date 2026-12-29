import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import { newOperationId } from '@/lib/operation-id';
import { useAuth } from '@/app/auth-context';
import type { Task } from '@/lib/types';
import type { RecurrenceInfo, RecurrenceRule, RecurrenceTemplate } from '@shared/recurrence';
import type { DateFilter, TaskFields } from '@shared/tasks';

export const PAGE_SIZE = 20;

export type TaskFilters = {
  query: string;
  categoryId: string | null;
  status: 'open' | 'not_started' | 'in_progress' | 'completed' | null;
  date: DateFilter | null;
  deleted: boolean;
  today: string;
  pageSize?: number;
};

export function useTaskList(filters: TaskFilters) {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  const pageSize = filters.pageSize ?? PAGE_SIZE;
  return useInfiniteQuery({
    queryKey: queryKeys.taskList(userId, filters),
    enabled: Boolean(userId),
    initialPageParam: null as { created: string; id: string } | null,
    queryFn: ({ pageParam }) =>
      api<Task[]>('POST', '/tasks/search', {
        query: filters.query.trim() || null,
        category: filters.categoryId,
        status: filters.status,
        date: filters.date,
        today: filters.today,
        deleted: filters.deleted,
        cursor: pageParam,
        limit: pageSize,
      }),
    getNextPageParam: (last) => {
      const tail = last.at(-1);
      return last.length === pageSize && tail ? { created: tail.created_at, id: tail.id } : null;
    },
  });
}

// The task screen starts from what is on the server now: another occurrence may have changed the whole series.
const alwaysFresh = { gcTime: 0 } as const;

export function useTask(id: string | undefined) {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useQuery({
    ...alwaysFresh,
    queryKey: queryKeys.task(userId, id ?? ''),
    enabled: Boolean(userId && id),
    queryFn: () =>
      api<Task>('GET', `/tasks/${encodeURIComponent(id ?? '')}`).catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 404) return null;
        throw err;
      }),
  });
}

export function useSubtasks(taskId: string | undefined) {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useQuery({
    ...alwaysFresh,
    queryKey: queryKeys.subtasks(userId, taskId ?? ''),
    enabled: Boolean(userId && taskId),
    queryFn: () => api<Task[]>('GET', `/tasks/${encodeURIComponent(taskId ?? '')}/subtasks`),
  });
}

/** The series of an occurrence; null for a task that does not repeat. */
export function useRecurrence(taskId: string | undefined, enabled: boolean) {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useQuery({
    ...alwaysFresh,
    queryKey: queryKeys.recurrence(userId, taskId ?? ''),
    enabled: Boolean(userId && taskId && enabled),
    queryFn: async () => (await api<{ rule: RecurrenceInfo | null }>('GET', `/tasks/${encodeURIComponent(taskId ?? '')}/recurrence`)).rule,
  });
}

type SeriesInput = { rule: RecurrenceRule; template: RecurrenceTemplate };

/** All task writes go through SQL functions with expected version + operation id. */
export function useTaskMutations() {
  const qc = useQueryClient();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  // A task that was taken from a group changes there too.
  const invalidate = () =>
    Promise.all([queryKeys.tasks(userId), queryKeys.groups(userId)].map((queryKey) => qc.invalidateQueries({ queryKey })));

  const save = useMutation({
    mutationFn: (input: { id: string | null; fields: TaskFields; expectedVersion: number | null }) =>
      api<Task>('POST', '/tasks/save', { ...input, operationId: newOperationId() }),
    onSuccess: invalidate,
  });
  const complete = useMutation({
    mutationFn: ({ task, completed }: { task: Task; completed: boolean }) =>
      api<Task>('POST', `/tasks/${task.id}/complete`, { completed, expectedVersion: task.version, operationId: newOperationId() }),
    onSettled: invalidate,
  });
  const remove = useMutation({
    mutationFn: (task: Task) =>
      api<Task>('POST', `/tasks/${task.id}/delete`, { expectedVersion: task.version, operationId: newOperationId() }),
    onSettled: invalidate,
  });
  const restore = useMutation({
    mutationFn: (id: string) => api<Task>('POST', `/tasks/${id}/restore`, { operationId: newOperationId() }),
    onSettled: invalidate,
  });
  const createSeries = useMutation({
    mutationFn: (input: SeriesInput & { id: string | null; expectedVersion: number | null }) =>
      api<Task>('POST', '/tasks/recurring', { ...input, operationId: newOperationId() }),
    onSuccess: invalidate,
  });
  const changeFuture = useMutation({
    mutationFn: ({ id, ...input }: SeriesInput & { id: string; expectedVersion: number; ruleVersion: number }) =>
      api<Task>('POST', `/tasks/${id}/recurrence/future`, { ...input, operationId: newOperationId() }),
    onSuccess: invalidate,
  });
  const stopSeries = useMutation({
    mutationFn: (input: { id: string; ruleVersion: number; deleteThis: boolean; save?: { fields: TaskFields; expectedVersion: number } }) =>
      api<{ ok: true }>('POST', `/tasks/${input.id}/recurrence/stop`, {
        ruleVersion: input.ruleVersion,
        deleteThis: input.deleteThis,
        save: input.save ? { ...input.save, operationId: newOperationId() } : null,
      }),
    onSuccess: invalidate,
  });
  /** The task as it is on the server now. */
  const fetchOne = (id: string) => api<Task>('GET', `/tasks/${encodeURIComponent(id)}`);
  return { fetchOne, save, complete, remove, restore, createSeries, changeFuture, stopSeries };
}
