import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { queryKeys } from '@/lib/query-keys';
import { newOperationId } from '@/lib/operation-id';
import { useAuth } from '@/app/auth-context';
import type { Json, Task } from '@/lib/database.types';
import type { DateFilter, TaskFields } from '@shared/tasks';

export const PAGE_SIZE = 20;

export type TaskFilters = {
  query: string;
  categoryId: string | null;
  status: 'open' | 'not_started' | 'in_progress' | 'completed' | null;
  date: DateFilter | null;
  deleted: boolean;
  today: string;
};

export function useTaskList(filters: TaskFilters) {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useInfiniteQuery({
    queryKey: queryKeys.taskList(userId, filters),
    enabled: Boolean(userId),
    initialPageParam: null as { created: string; id: string } | null,
    queryFn: async ({ pageParam }): Promise<Task[]> => {
      const { data, error } = await supabase.rpc('search_tasks', {
        p_query: filters.query.trim() || null,
        p_category: filters.categoryId,
        p_status: filters.status,
        p_date: filters.date,
        p_today: filters.today,
        p_deleted: filters.deleted,
        p_cursor_created: pageParam?.created ?? null,
        p_cursor_id: pageParam?.id ?? null,
        p_limit: PAGE_SIZE,
      });
      if (error) throw error;
      return data;
    },
    getNextPageParam: (last) => {
      const tail = last.at(-1);
      return last.length === PAGE_SIZE && tail ? { created: tail.created_at, id: tail.id } : null;
    },
  });
}

export function useTask(id: string | undefined) {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useQuery({
    queryKey: queryKeys.task(userId, id ?? ''),
    enabled: Boolean(userId && id),
    queryFn: async (): Promise<Task | null> => {
      const { data, error } = await supabase.from('tasks').select('*').eq('id', id ?? '').is('deleted_at', null).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

/** All task writes go through the RPCs with expected version + operation id. */
export function useTaskMutations() {
  const qc = useQueryClient();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  const invalidate = () => qc.invalidateQueries({ queryKey: queryKeys.tasks(userId) });

  const save = useMutation({
    mutationFn: async (input: { id: string | null; fields: TaskFields; expectedVersion: number | null }) => {
      const { data, error } = await supabase.rpc('task_save', {
        p_id: input.id,
        p_fields: input.fields as unknown as Json,
        p_expected_version: input.expectedVersion,
        p_operation_id: newOperationId(),
      });
      if (error) throw error;
      return data;
    },
    onSuccess: invalidate,
  });
  const complete = useMutation({
    mutationFn: async (input: { task: Task; completed: boolean }) => {
      const { data, error } = await supabase.rpc('task_complete', {
        p_id: input.task.id,
        p_completed: input.completed,
        p_expected_version: input.task.version,
        p_operation_id: newOperationId(),
      });
      if (error) throw error;
      return data;
    },
    onSettled: invalidate,
  });
  const remove = useMutation({
    mutationFn: async (task: Task) => {
      const { data, error } = await supabase.rpc('task_delete', {
        p_id: task.id,
        p_expected_version: task.version,
        p_operation_id: newOperationId(),
      });
      if (error) throw error;
      return data;
    },
    onSettled: invalidate,
  });
  const restore = useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.rpc('task_restore', { p_id: id, p_operation_id: newOperationId() });
      if (error) throw error;
      return data;
    },
    onSettled: invalidate,
  });
  return { save, complete, remove, restore };
}
