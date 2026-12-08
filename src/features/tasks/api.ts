import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { queryKeys } from '@/lib/query-keys';
import { newOperationId } from '@/lib/operation-id';
import { useAuth } from '@/app/auth-context';
import type { Json, RecurrenceRule, Task, TaskMetaRow } from '@/lib/database.types';
import type { DateFilter, RecurrenceTemplate, TaskFields } from '@shared/tasks';
import type { RecurrenceRuleInput } from '@shared/recurrence';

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

/** Subtask counts and prerequisites for the tasks on screen. */
export function useTaskMeta(ids: string[]) {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  const sorted = [...ids].sort();
  return useQuery({
    queryKey: queryKeys.taskMeta(userId, sorted),
    enabled: Boolean(userId) && sorted.length > 0,
    queryFn: async (): Promise<Map<string, TaskMetaRow>> => {
      const { data, error } = await supabase.rpc('task_meta', { p_ids: sorted });
      if (error) throw error;
      return new Map(data.map((r) => [r.task_id, r]));
    },
  });
}

export function useSubtasks(parentId: string | undefined) {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useQuery({
    queryKey: queryKeys.subtasks(userId, parentId ?? ''),
    enabled: Boolean(userId && parentId),
    queryFn: async (): Promise<Task[]> => {
      const { data, error } = await supabase
        .from('tasks')
        .select('*')
        .eq('parent_id', parentId ?? '')
        .is('deleted_at', null)
        .order('created_at', { ascending: true });
      if (error) throw error;
      return data;
    },
  });
}

export function useRecurrenceRule(ruleId: string | null | undefined) {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useQuery({
    queryKey: queryKeys.rule(userId, ruleId ?? ''),
    enabled: Boolean(userId && ruleId),
    queryFn: async (): Promise<RecurrenceRule | null> => {
      const { data, error } = await supabase.from('recurrence_rules').select('*').eq('id', ruleId ?? '').maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

/** Creates the occurrences of recurring tasks that came due since the last visit. Runs once per session. */
export function useRecurrenceCatchUp() {
  const qc = useQueryClient();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useQuery({
    queryKey: ['user', userId, 'recurrence-catch-up'],
    enabled: Boolean(userId),
    staleTime: 60 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('recurrence_catch_up');
      if (error) throw error;
      if (data > 0) await qc.invalidateQueries({ queryKey: queryKeys.tasks(userId) });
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
    mutationFn: async ({ task, removeDependencies = false }: { task: Task; removeDependencies?: boolean }) => {
      const { data, error } = await supabase.rpc('task_delete', {
        p_id: task.id,
        p_expected_version: task.version,
        p_operation_id: newOperationId(),
        p_remove_dependencies: removeDependencies,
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
  const recurrenceCreate = useMutation({
    mutationFn: async (input: { rule: RecurrenceRuleInput; template: RecurrenceTemplate; task: Task | null }) => {
      const { data, error } = await supabase.rpc('recurrence_create', {
        p_rule: input.rule as unknown as Json,
        p_template: input.template as unknown as Json,
        p_task_id: input.task?.id ?? null,
        p_expected_version: input.task?.version ?? null,
        p_operation_id: newOperationId(),
      });
      if (error) throw error;
      return data;
    },
    onSuccess: invalidate,
  });
  const recurrenceUpdateFuture = useMutation({
    mutationFn: async (input: { rule: RecurrenceRule; fromDay: string; next: RecurrenceRuleInput; template: RecurrenceTemplate }) => {
      const { data, error } = await supabase.rpc('recurrence_update_future', {
        p_rule_id: input.rule.id,
        p_from_day: input.fromDay,
        p_rule: input.next as unknown as Json,
        p_template: input.template as unknown as Json,
        p_expected_version: input.rule.version,
        p_operation_id: newOperationId(),
      });
      if (error) throw error;
      return data;
    },
    onSettled: invalidate,
  });
  const recurrenceStop = useMutation({
    mutationFn: async (input: { rule: RecurrenceRule; fromDay: string; removeDependencies?: boolean }) => {
      const { data, error } = await supabase.rpc('recurrence_stop', {
        p_rule_id: input.rule.id,
        p_from_day: input.fromDay,
        p_expected_version: input.rule.version,
        p_remove_dependencies: input.removeDependencies ?? false,
        p_operation_id: newOperationId(),
      });
      if (error) throw error;
      return data;
    },
    onSettled: invalidate,
  });
  const setDependencies = useMutation({
    mutationFn: async (input: { taskId: string; prerequisites: string[] }) => {
      const { data, error } = await supabase.rpc('dependency_set', {
        p_task_id: input.taskId,
        p_prerequisites: input.prerequisites,
        p_operation_id: newOperationId(),
      });
      if (error) throw error;
      return data;
    },
    onSettled: invalidate,
  });
  return { save, complete, remove, restore, recurrenceCreate, recurrenceUpdateFuture, recurrenceStop, setDependencies };
}
