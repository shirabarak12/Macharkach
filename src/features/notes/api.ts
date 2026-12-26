import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/app/auth-context';
import { api } from '@/lib/api';
import { newOperationId } from '@/lib/operation-id';
import { queryKeys } from '@/lib/query-keys';
import type { TaskFields } from '@shared/tasks';

export type Note = { id: string; body: string; deleted_at: string | null; created_at: string; updated_at: string; version: number };
const PAGE = 20;

export function useNotes(query: string, deleted: boolean) {
  const userId = useAuth().session?.user.id ?? '';
  return useInfiniteQuery({
    queryKey: [...queryKeys.notes(userId), { query, deleted }],
    enabled: Boolean(userId),
    initialPageParam: null as { created: string; id: string } | null,
    queryFn: ({ pageParam }) => api<Note[]>('POST', '/notes/search', { query, deleted, cursor: pageParam, limit: PAGE }),
    getNextPageParam: (last) => {
      const tail = last.at(-1);
      return last.length === PAGE && tail ? { created: tail.created_at, id: tail.id } : null;
    },
  });
}

export function useNoteMutations() {
  const qc = useQueryClient();
  const userId = useAuth().session?.user.id ?? '';
  const refresh = () => qc.invalidateQueries({ queryKey: queryKeys.notes(userId) });
  const save = useMutation({
    mutationFn: (input: { id: string | null; body: string; expectedVersion: number | null }) =>
      api<Note>('POST', '/notes/save', { ...input, operationId: newOperationId() }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (note: Note) => api('POST', `/notes/${note.id}/delete`, { expectedVersion: note.version }),
    onSettled: refresh,
  });
  const restore = useMutation({ mutationFn: (id: string) => api('POST', `/notes/${id}/restore`, {}), onSettled: refresh });
  const toTask = useMutation({
    mutationFn: ({ note, fields }: { note: Note; fields: TaskFields }) =>
      api<{ id: string }>('POST', `/notes/${note.id}/task`, { fields, expectedVersion: note.version, operationId: newOperationId() }),
    onSuccess: () => Promise.all([refresh(), qc.invalidateQueries({ queryKey: queryKeys.tasks(userId) })]),
  });
  return { refresh, save, remove, restore, toTask };
}
