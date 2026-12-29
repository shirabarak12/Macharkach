import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/app/auth-context';
import { api, ApiError } from '@/lib/api';
import { newOperationId } from '@/lib/operation-id';
import { queryKeys } from '@/lib/query-keys';
import type { GroupDetails, GroupSummary, HomeShared, Invite, SharedForm, SharedTask } from '@shared/groups';

const useUserId = () => useAuth().session?.user.id ?? '';
const orNull = (err: unknown) => {
  if (err instanceof ApiError && err.status === 404) return null;
  throw err;
};

export function useGroups() {
  const userId = useUserId();
  return useQuery({ queryKey: queryKeys.groupList(userId), enabled: Boolean(userId), queryFn: () => api<GroupSummary[]>('GET', '/groups') });
}

/** null: the group is closed, or the user is not a member. */
export function useGroup(id: string) {
  const userId = useUserId();
  return useQuery({
    queryKey: queryKeys.group(userId, id),
    enabled: Boolean(userId),
    gcTime: 0,
    queryFn: () => api<GroupDetails>('GET', `/groups/${encodeURIComponent(id)}`).catch(orNull),
  });
}

export function useSharedMine() {
  const userId = useUserId();
  return useQuery({ queryKey: queryKeys.sharedMine(userId), enabled: Boolean(userId), queryFn: () => api<HomeShared[]>('GET', '/shared/mine') });
}

export function useInvite(token: string | null) {
  const userId = useUserId();
  return useQuery({
    queryKey: [...queryKeys.groups(userId), 'invite', token],
    enabled: Boolean(userId && token),
    gcTime: 0,
    queryFn: () => api<Invite>('POST', '/invites/look', { token }).catch(orNull),
  });
}

type SaveInput = { id: string | null; fields: SharedForm; assignee?: string | null; version: number | null };

export function useGroupMutations() {
  const qc = useQueryClient();
  const userId = useUserId();
  // A shared task that I took is also one of my own tasks.
  const refresh = () => Promise.all([queryKeys.groups(userId), queryKeys.tasks(userId)].map((queryKey) => qc.invalidateQueries({ queryKey })));
  const post = <T = unknown>(path: string, body: unknown = {}) => api<T>('POST', path, body);

  const create = useMutation({ mutationFn: (name: string) => post<{ id: string }>('/groups', { name, operationId: newOperationId() }), onSuccess: refresh });
  const rename = useMutation({ mutationFn: ({ id, name }: { id: string; name: string }) => post(`/groups/${id}/rename`, { name }), onSuccess: refresh });
  const leave = useMutation({ mutationFn: (id: string) => post(`/groups/${id}/leave`), onSuccess: refresh });
  const addList = useMutation({ mutationFn: ({ id, name }: { id: string; name: string }) => post(`/groups/${id}/lists`, { name }), onSuccess: refresh });
  const renameList = useMutation({
    mutationFn: ({ id, listId, name }: { id: string; listId: string; name: string }) => post(`/groups/${id}/lists/rename`, { listId, name }),
    onSuccess: refresh,
  });
  const removeList = useMutation({ mutationFn: (id: string) => post(`/lists/${id}/delete`), onSettled: refresh });
  const invite = useMutation({ mutationFn: (id: string) => post<{ token: string }>(`/groups/${id}/invites`), onSuccess: refresh });
  const cancelInvite = useMutation({ mutationFn: (id: string) => post(`/invites/${id}/cancel`), onSettled: refresh });
  const join = useMutation({ mutationFn: (token: string) => post<{ id: string }>('/invites/accept', { token }), onSuccess: refresh });

  const save = useMutation({ mutationFn: (input: SaveInput) => post<{ id: string }>('/shared/save', { ...input, operationId: newOperationId() }), onSuccess: refresh });
  const assign = useMutation({
    mutationFn: ({ task, to }: { task: SharedTask; to: string | null }) => post(`/shared/${task.id}/assign`, { to, version: task.version }),
    onSettled: refresh,
  });
  const answer = useMutation({
    mutationFn: ({ task, accept }: { task: SharedTask; accept: boolean }) => post(`/shared/${task.id}/answer`, { accept, version: task.version }),
    onSettled: refresh,
  });
  const complete = useMutation({
    mutationFn: ({ task, done }: { task: SharedTask; done: boolean }) => post(`/shared/${task.id}/complete`, { done, version: task.version }),
    onSettled: refresh,
  });
  const remove = useMutation({ mutationFn: (task: SharedTask) => post(`/shared/${task.id}/delete`, { version: task.version }), onSettled: refresh });
  const restore = useMutation({ mutationFn: (id: string) => post(`/shared/${id}/restore`), onSettled: refresh });
  return { create, rename, leave, addList, renameList, removeList, invite, cancelInvite, join, save, assign, answer, complete, remove, restore };
}
